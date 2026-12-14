import Foundation
import ImageIO

@MainActor
final class MachunCoverStore {
    private static let maximumBytes = 5 * 1024 * 1024
    private static let parallelDownloads = 4

    private let directory: URL
    private let source = URL(string: "https://otoge-db.net/chunithm/jacket/")!
    let mimeType = "image/jpeg"
    private let client = MachunHTTPClient(timeout: 15, limit: MachunCoverStore.maximumBytes, connections: MachunCoverStore.parallelDownloads)
    private var cached = Set<String>()
    private var failed = Set<String>()
    private var state = "idle"
    private var batch: Task<Void, Never>?
    private var inFlight: [String: Task<Data, Error>] = [:]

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

    func status(filenames: Set<String>) -> [String: Any] {
        [
            "state": state,
            "total": filenames.count,
            "cached": filenames.intersection(cached).count,
            "failed": filenames.intersection(failed).count,
        ]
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
        // A disappearing WebKit image must not cancel a concurrent export or batch download.
        let download = Task { try await downloadImage(filename) }
        inFlight[filename] = download
        defer { inFlight[filename] = nil }
        return try await download.value
    }

    private func downloadImage(_ filename: String) async throws -> Data {
        var request = URLRequest(url: source.appendingPathComponent(filename))
        request.setValue(mimeType, forHTTPHeaderField: "Accept")
        let response = try await client.fetch(request)
        guard response.status == 200, response.mimeType == mimeType, isCoverImage(response.data) else {
            throw MachunServiceError("曲绘不可用或响应格式无效。")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try response.data.write(to: directory.appendingPathComponent(filename), options: .atomic)
        cached.insert(filename)
        failed.remove(filename)
        return response.data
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
