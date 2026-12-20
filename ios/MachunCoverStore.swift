import Foundation
import ImageIO

@MainActor
final class MachunCoverStore {
    private static let maximumBytes = 5 * 1024 * 1024
    private static let parallelDownloads = 2
    private static let requestSpacing: TimeInterval = 0.35
    private static let failureThreshold = 5
    private static let cooldown: TimeInterval = 60

    private let directory: URL
    private let source = URL(string: "https://otoge-db.net/chunithm/jacket/")!
    let mimeType = "image/jpeg"
    private let client = MachunHTTPClient(timeout: 15, limit: MachunCoverStore.maximumBytes, connections: MachunCoverStore.parallelDownloads)
    private var cached = Set<String>()
    private var failed = Set<String>()
    private var state = "idle"
    private var batch: Task<Void, Never>?
    private var inFlight: [String: Task<Data, Error>] = [:]
    private var missingUntil: [String: Date] = [:]
    private var retryAt = Date.distantPast
    private var nextRequestAt = Date.distantPast
    private var consecutiveFailures = 0
    private var active = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []

    init(directory: URL) {
        self.directory = directory
        cached = scanCache()
    }

    func supports(_ filename: String) -> Bool {
        guard filename.hasSuffix(".jpg") else { return false }
        let stem = filename.dropLast(4).utf8
        return !stem.isEmpty && stem.count <= 128 && stem.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95
        }
    }

    func cachedSources(filenames: Set<String>) -> [String] {
        Array(filenames.intersection(cached))
    }

    func status(filenames: Set<String>) -> [String: Any] {
        var result: [String: Any] = [
            "state": state,
            "total": filenames.count,
            "cached": filenames.intersection(cached).count,
            "failed": filenames.intersection(failed).count,
        ]
        if retryAt > Date() { result["retryAt"] = retryAt.timeIntervalSince1970 * 1000 }
        return result
    }

    func start(filenames: Set<String>) -> [String: Any] {
        guard batch == nil else { return status(filenames: filenames) }
        cached = scanCache()
        failed.removeAll()
        let missing = filenames.subtracting(cached).sorted()
        guard !missing.isEmpty else {
            state = "complete"
            return status(filenames: filenames)
        }
        state = "downloading"
        batch = Task {
            await downloadAll(missing)
            state = "complete"
            batch = nil
        }
        return status(filenames: filenames)
    }

    func image(filename: String) async throws -> Data {
        guard supports(filename) else { throw MachunServiceError("曲绘路径无效。") }
        if let pending = inFlight[filename] { return try await pending.value }
        if let data = cachedImage(filename) { return data }
        if let deadline = missingUntil[filename], deadline > Date() {
            throw MachunServiceError("曲绘暂不可用。")
        }
        missingUntil[filename] = nil
        // A disappearing WebKit image must not cancel a concurrent export or batch download.
        let download = Task { try await downloadImage(filename) }
        inFlight[filename] = download
        defer { inFlight[filename] = nil }
        return try await download.value
    }

    private func downloadImage(_ filename: String) async throws -> Data {
        var request = URLRequest(url: source.appendingPathComponent(filename))
        request.setValue(mimeType, forHTTPHeaderField: "Accept")
        let response = try await fetchImage(request, filename: filename)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try response.data.write(to: directory.appendingPathComponent(filename), options: .atomic)
        cached.insert(filename)
        failed.remove(filename)
        return response.data
    }

    private func retryDeadline(_ header: String?) -> Date {
        let value = header?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if let seconds = Int(value), seconds > 0 { return Date().addingTimeInterval(TimeInterval(seconds)) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE',' dd MMM yyyy HH':'mm':'ss zzz"
        if let deadline = formatter.date(from: value), deadline > Date() { return deadline }
        return Date().addingTimeInterval(Self.cooldown)
    }

    private func recordFailure() {
        consecutiveFailures += 1
        if consecutiveFailures >= Self.failureThreshold {
            retryAt = max(retryAt, Date().addingTimeInterval(Self.cooldown))
            consecutiveFailures = 0
        }
    }

    private func fetchImage(_ request: URLRequest, filename: String) async throws -> MachunHTTPResponse {
        if active < Self.parallelDownloads {
            active += 1
        } else {
            await withCheckedContinuation { waiting.append($0) }
        }
        defer {
            if waiting.isEmpty { active -= 1 }
            else { waiting.removeFirst().resume() }
        }
        for _ in 0..<2 {
            while true {
                let delay = max(nextRequestAt, retryAt).timeIntervalSinceNow
                if delay <= 0 { break }
                try await Task.sleep(for: .seconds(min(delay, 60)))
            }
            nextRequestAt = Date().addingTimeInterval(Self.requestSpacing)
            do {
                let response = try await client.fetch(request)
                if response.status == 429 {
                    retryAt = max(retryAt, retryDeadline(response.retryAfter))
                    recordFailure()
                    continue
                }
                if response.status == 404 || response.status == 410 {
                    missingUntil[filename] = Date().addingTimeInterval(Self.cooldown)
                }
                guard response.status == 200, response.mimeType == mimeType, isCoverImage(response.data) else {
                    throw MachunServiceError("曲绘不可用或响应格式无效。")
                }
                consecutiveFailures = 0
                return response
            } catch {
                if !Task.isCancelled { recordFailure() }
                throw error
            }
        }
        throw MachunServiceError("曲绘下载已限流，请稍后重试。")
    }

    private func downloadAll(_ filenames: [String]) async {
        await withTaskGroup(of: Void.self) { group in
            var remaining = filenames.makeIterator()
            for _ in 0..<Self.parallelDownloads {
                guard let filename = remaining.next() else { break }
                group.addTask { await self.saveImage(filename) }
            }
            while await group.next() != nil, let filename = remaining.next() {
                group.addTask { await self.saveImage(filename) }
            }
        }
    }

    private func saveImage(_ filename: String) async {
        do {
            _ = try await image(filename: filename)
        } catch {
            if !cached.contains(filename) { failed.insert(filename) }
        }
    }

    private func cachedImage(_ filename: String) -> Data? {
        let file = directory.appendingPathComponent(filename)
        guard isCacheFile(file), let data = try? Data(contentsOf: file), isCoverImage(data) else {
            cached.remove(filename)
            return nil
        }
        cached.insert(filename)
        failed.remove(filename)
        return data
    }

    private func isCacheFile(_ file: URL) -> Bool {
        guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
              values.isSymbolicLink != true, values.isRegularFile == true,
              let size = values.fileSize, size >= 57, size <= Self.maximumBytes else { return false }
        return true
    }

    private func scanCache() -> Set<String> {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])) ?? []
        return Set(files.compactMap { file in
            let filename = file.lastPathComponent
            guard supports(filename), isCacheFile(file) else { return nil }
            return filename
        })
    }

    private func isCoverImage(_ data: Data) -> Bool {
        guard data.count >= 57, data.count <= Self.maximumBytes,
              data.starts(with: [0xff, 0xd8, 0xff]), data.suffix(2).elementsEqual([0xff, 0xd9]),
              let image = CGImageSourceCreateWithData(data as CFData, nil),
              let dimensions = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
              let width = dimensions[kCGImagePropertyPixelWidth] as? Int,
              let height = dimensions[kCGImagePropertyPixelHeight] as? Int else { return false }
        return (1...4_096).contains(width) && (1...4_096).contains(height)
    }
}
