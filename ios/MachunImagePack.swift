import Compression
import CryptoKit
import Foundation

struct MachunImagePack: Decodable {
    private struct Entry: Decodable {
        let name: String
        let offset: Int
        let length: Int
        let size: Int
    }

    private let sha256: String
    private let files: [Entry]

    private static let versionPattern = #"^[0-9a-f]{64}\z"#

    private func isComplete(at directory: URL) -> Bool {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey]
        guard let contents = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys)),
              contents.count == files.count else { return false }
        let sizes = Dictionary(uniqueKeysWithValues: files.map { ($0.name, $0.size) })
        return contents.allSatisfy { file in
            guard let expected = sizes[file.lastPathComponent],
                  let values = try? file.resourceValues(forKeys: keys) else { return false }
            return values.isRegularFile == true && values.fileSize == expected
        }
    }

    static func prepare(_ name: String, source: URL, cache: URL) throws -> URL {
        let base = source.appendingPathComponent(name)
        let manifest = try Data(contentsOf: base.appendingPathExtension("json"))
        let pack = try JSONDecoder().decode(Self.self, from: manifest)
        let directory = cache.appendingPathComponent(name, isDirectory: true)
        let manager = FileManager.default
        let pattern = name == "jackets" ? #"^[0-9]+\.webp\z"# : #"^[a-z0-9-]+\.webp\z"#
        guard pack.sha256.range(of: versionPattern, options: .regularExpression) != nil,
              (1...10_000).contains(pack.files.count),
              Set(pack.files.map(\.name)).count == pack.files.count,
              pack.files.allSatisfy({ $0.name.range(of: pattern, options: .regularExpression) != nil
                  && (12...1_048_576).contains($0.size) }),
              pack.files.reduce(0, { $0 + $1.size }) <= 128 * 1024 * 1024 else {
            throw CocoaError(.fileReadCorruptFile)
        }

        let destination = directory.appendingPathComponent(pack.sha256, isDirectory: true)
        if pack.isComplete(at: destination) { return destination }

        let archive = try Data(contentsOf: base.appendingPathExtension("zip"), options: .mappedIfSafe)
        guard SHA256.hash(data: archive).map({ String(format: "%02x", $0) }).joined() == pack.sha256 else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let staging = directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: staging) }

        // The signed index points directly to each raw DEFLATE stream in the ZIP.
        try archive.withUnsafeBytes { bytes in
            for file in pack.files {
                guard file.offset >= 0, file.length > 0, file.offset <= bytes.count - file.length,
                      let start = bytes.bindMemory(to: UInt8.self).baseAddress else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                var image = Data(count: file.size + 1)
                let size = image.withUnsafeMutableBytes { output in
                    compression_decode_buffer(output.bindMemory(to: UInt8.self).baseAddress!, output.count,
                                              start + file.offset, file.length, nil, COMPRESSION_ZLIB)
                }
                guard size == file.size, image.starts(with: "RIFF".utf8), image[8..<12].elementsEqual("WEBP".utf8) else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                image.removeLast()
                try image.write(to: staging.appendingPathComponent(file.name))
            }
        }

        if manager.fileExists(atPath: destination.path) { try manager.removeItem(at: destination) }
        try manager.moveItem(at: staging, to: destination)
        for old in (try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.isDirectoryKey])) ?? [] {
            let name = old.lastPathComponent
            guard name != pack.sha256,
                  name.range(of: versionPattern, options: .regularExpression) != nil || UUID(uuidString: name) != nil,
                  (try? old.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true else { continue }
            try? manager.removeItem(at: old)
        }
        return destination
    }
}
