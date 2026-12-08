import Foundation
import ImageIO

@MainActor
final class MachunCoverStore {
    private static let maximumBytes = 5 * 1024 * 1024
    private static let parallelDownloads = 4
    private static let pngHeader: [UInt8] = [137, 80, 78, 71, 13, 10, 26, 10]
    private static let pngEnd: [UInt8] = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]

    private let directory: URL
    private let region: MachunWorkspaceRegion
    private let source: URL
    let mimeType: String
    private let client = MachunHTTPClient(timeout: 15, limit: MachunCoverStore.maximumBytes, connections: MachunCoverStore.parallelDownloads)
    private var cached = Set<String>()
    private var failed = Set<String>()
    private var state = "idle"
    private var batch: Task<Void, Never>?

    init(directory: URL, region: MachunWorkspaceRegion) {
        self.directory = directory
        self.region = region
        source = URL(string: region == .cn
            ? "https://assets2.lxns.net/chunithm/jacket/" : "https://otoge-db.net/chunithm/jacket/")!
        mimeType = region == .cn ? "image/png" : "image/jpeg"
        cached = scanCache()
    }

    nonisolated static func isSongID(_ id: String) -> Bool {
        !id.isEmpty && id.utf8.count <= 12 && id.utf8.allSatisfy { (48...57).contains($0) }
    }

    func supports(_ filename: String) -> Bool {
        if region == .cn {
            return filename.hasSuffix(".png") && Self.isSongID(String(filename.dropLast(4)))
        }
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
        if let data = cachedImage(filename) { return data }

        var request = URLRequest(url: source.appendingPathComponent(filename))
        request.setValue(mimeType, forHTTPHeaderField: "Accept")
        let response = try await client.fetch(request)
        guard response.status == 200, response.mimeType == mimeType, isCoverImage(response.data) else {
            throw MachunServiceError("曲绘不可用或响应格式无效。")
        }
        return response.data
    }

    private func downloadAll(_ filenames: [String]) async {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            failed.formUnion(filenames)
            return
        }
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
            let data = try await image(filename: filename)
            try Task.checkCancellation()
            try data.write(to: directory.appendingPathComponent(filename), options: .atomic)
            cached.insert(filename)
            failed.remove(filename)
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
        if region == .cn { return Self.isPNG(data) }
        guard data.count >= 57, data.count <= Self.maximumBytes,
              data.starts(with: [0xff, 0xd8, 0xff]), data.suffix(2).elementsEqual([0xff, 0xd9]),
              let image = CGImageSourceCreateWithData(data as CFData, nil),
              let dimensions = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
              let width = dimensions[kCGImagePropertyPixelWidth] as? Int,
              let height = dimensions[kCGImagePropertyPixelHeight] as? Int else { return false }
        return (1...4_096).contains(width) && (1...4_096).contains(height)
    }

    private static func isPNG(_ data: Data) -> Bool {
        guard data.count >= 57, data.count <= maximumBytes,
              data.starts(with: pngHeader), data.suffix(pngEnd.count).elementsEqual(pngEnd),
              data[12..<16].elementsEqual([73, 72, 68, 82]) else { return false }
        let width = data[16..<20].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        let height = data[20..<24].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        return (1...4_096).contains(width) && (1...4_096).contains(height)
    }
}
