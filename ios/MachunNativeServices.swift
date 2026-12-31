import Foundation
import Security
import SQLite3

struct MachunServiceError: LocalizedError {
    var errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

enum MachunWorkspaceRegion: String {
    case cn, jp

    init?(url: URL) {
        let regions = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.filter { $0.name == "region" } ?? []
        if regions.isEmpty {
            self = .cn
        } else {
            guard regions.count == 1, let value = regions[0].value else { return nil }
            self.init(rawValue: value)
        }
    }

    // A CN document can use JP settings. Only the LXNS flow may then target CN storage.
    func bridgeTarget(_ request: String, params: [String: Any]) -> (operation: String, region: Self)? {
        var operation = request
        var region = self
        if operation.hasPrefix("settings.") {
            guard self == .cn else { return nil }
            operation.removeFirst("settings.".count)
            region = .jp
        }
        if operation.hasPrefix("lxns.cn.") {
            guard region == .jp else { return nil }
            operation.removeFirst("lxns.cn.".count)
            switch operation {
            case "storage.read", "storage.write":
                guard let key = params["key"] as? String, key == "source" || key == "workspace" else { return nil }
            case "token.present": break
            case "token.write": guard params["token"] is NSNull else { return nil }
            case "lxns.request": guard params["token"] == nil else { return nil }
            default: return nil
            }
            region = .cn
        } else if region != self {
            switch operation {
            case "storage.read", "storage.write", "token.present", "token.write", "lxns.request",
                 "portal.identity", "portal.bind", "portal.cancel", "portal.unbind", "portal.sync", "portal.syncB50": break
            default: return nil
            }
        }
        if let requested = params["region"], requested as? String != region.rawValue { return nil }
        return (operation, region)
    }
}

@MainActor
final class MachunNativeServices {
    private let cnStorage: MachunSQLiteStore
    private let databaseDirectory: URL
    private var jpStorage: MachunSQLiteStore?
    private let lxns = MachunHTTPClient(timeout: 30, limit: 16 * 1024 * 1024, connections: 2)

    convenience init() throws {
        let files = FileManager.default
        let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        try self.init(databaseDirectory: support.appendingPathComponent("MACHUN1-CN", isDirectory: true))
    }

    init(databaseDirectory: URL) throws {
        self.databaseDirectory = databaseDirectory
        cnStorage = try MachunSQLiteStore(directory: databaseDirectory)
    }

    func perform(operation: String, params: [String: Any], region: MachunWorkspaceRegion) async throws -> Any {
        let keychain = MachunTokenStore(region: region)
        switch operation {
        case "storage.read":
            let key = try storageKey(in: params, region: region)
            return try storage(for: region).read(key: key)
        case "storage.write":
            let key = try storageKey(in: params, region: region)
            guard let value = params["value"] as? [String: Any], JSONSerialization.isValidJSONObject(value) else {
                throw MachunServiceError("本地数据格式无效。")
            }
            try storage(for: region).write(key: key, value: value)
            return true
        case "token.present":
            return try keychain.read() != nil
        case "token.write":
            if params["token"] is NSNull {
                try keychain.delete()
            } else {
                try keychain.write(verifiedToken(params["token"]))
            }
            return true
        case "lxns.request":
            guard let scores = params["scores"] as? Bool else {
                throw MachunServiceError("落雪请求无效。")
            }
            let token = try params["token"].map(verifiedToken) ?? keychain.read()
            return try await requestLxns(scores: scores, token: token)
        case "chartPreview.index":
            let index = chartDirectory.appendingPathComponent("index.json")
            guard FileManager.default.isReadableFile(atPath: index.path),
                  FileManager.default.isReadableFile(atPath: chartDirectory.appendingPathComponent("charts.bin").path) else {
                return ["version": 1, "entries": [:]] as [String: Any]
            }
            return try JSONSerialization.jsonObject(with: Data(contentsOf: index))
        case "chartPreview.read":
            return try chartBytes(params)
        default:
            throw MachunServiceError("该操作在当前版本不可用。")
        }
    }

    private var chartDirectory: URL {
        Bundle.main.bundleURL.appendingPathComponent("www/chart-preview", isDirectory: true)
    }

    private func chartBytes(_ params: [String: Any]) throws -> String {
        func integer(_ key: String) -> Int? {
            guard let value = params[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID() else { return nil }
            return value as? Int
        }
        let invalidRange = MachunServiceError("谱面读取范围无效。")
        guard let offset = integer("offset"), offset >= 0, let length = integer("length"),
              (1...1_048_576).contains(length) else { throw invalidRange }
        let file = try FileHandle(forReadingFrom: chartDirectory.appendingPathComponent("charts.bin"))
        defer { try? file.close() }
        let size = try file.seekToEnd()
        guard UInt64(offset) <= size, UInt64(length) <= size - UInt64(offset) else { throw invalidRange }
        try file.seek(toOffset: UInt64(offset))
        guard let bytes = try file.read(upToCount: length), bytes.count == length else { throw invalidRange }
        return bytes.base64EncodedString()
    }

    private func storage(for region: MachunWorkspaceRegion) throws -> MachunSQLiteStore {
        if region == .cn { return cnStorage }
        if let jpStorage { return jpStorage }
        let storage = try MachunSQLiteStore(directory: databaseDirectory.appendingPathComponent("jp", isDirectory: true))
        jpStorage = storage
        return storage
    }

    private func storageKey(in params: [String: Any], region: MachunWorkspaceRegion) throws -> String {
        guard params["region"] as? String == region.rawValue,
              let key = params["key"] as? String,
              key == "workspace" || key == "source" || (region == .jp && key == "browserSources") else {
            throw MachunServiceError("本地数据请求无效。")
        }
        return key
    }

    private func verifiedToken(_ value: Any?) throws -> String {
        guard let token = value as? String,
              !token.isEmpty, token.utf8.count <= 4096,
              token.utf8.allSatisfy({ (33...126).contains($0) }) else {
            throw MachunServiceError("落雪 Token 格式无效。")
        }
        return token
    }

    private func requestLxns(scores: Bool, token: String?) async throws -> [String: Any] {
        guard let token else { return ["status": 401, "body": ""] }
        let playerURL = URL(string: "https://maimai.lxns.net/api/v0/user/chunithm/player")!
        var request = URLRequest(url: scores ? playerURL.appendingPathComponent("scores") : playerURL)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(token, forHTTPHeaderField: "X-User-Token")

        let response: MachunHTTPResponse
        do {
            response = try await lxns.fetch(request)
        } catch {
            throw MachunServiceError("落雪连接失败或响应过大，请稍后重试。")
        }
        guard let body = String(data: response.data, encoding: .utf8) else {
            throw MachunServiceError("落雪返回的数据格式无效。")
        }
        return ["status": response.status, "body": body]
    }
}

private final class MachunSQLiteStore {
    private let handle: OpaquePointer
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    private static let maximumValueBytes = 32 * 1024 * 1024

    init(directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        var connection: OpaquePointer?
        let status = sqlite3_open_v2(
            directory.appendingPathComponent("machun1.sqlite").path,
            &connection,
            SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
            nil
        )
        guard status == SQLITE_OK, let connection else {
            sqlite3_close(connection)
            throw MachunServiceError("无法打开 iPhone 本地数据库。")
        }
        guard sqlite3_exec(connection, "CREATE TABLE IF NOT EXISTS local_state (key TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL)", nil, nil, nil) == SQLITE_OK else {
            sqlite3_close(connection)
            throw MachunServiceError("无法初始化 iPhone 本地数据库。")
        }
        handle = connection
    }

    deinit { sqlite3_close(handle) }

    func read(key: String) throws -> Any {
        let statement = try prepare("SELECT value FROM local_state WHERE key = ?")
        defer { sqlite3_finalize(statement) }
        guard sqlite3_bind_text(statement, 1, key, -1, Self.transient) == SQLITE_OK else { throw readError() }
        let result = sqlite3_step(statement)
        if result == SQLITE_DONE { return NSNull() }
        let size = Int(sqlite3_column_bytes(statement, 0))
        guard result == SQLITE_ROW, size > 0, size <= Self.maximumValueBytes,
              let bytes = sqlite3_column_blob(statement, 0),
              let object = try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: size)) as? [String: Any] else {
            throw readError()
        }
        return object
    }

    func write(key: String, value: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: value)
        guard data.count <= Self.maximumValueBytes else { throw MachunServiceError("本地数据过大，无法保存。") }
        let statement = try prepare("INSERT INTO local_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        defer { sqlite3_finalize(statement) }
        let binding = data.withUnsafeBytes { buffer in
            sqlite3_bind_blob(statement, 2, buffer.baseAddress, Int32(buffer.count), Self.transient)
        }
        guard sqlite3_bind_text(statement, 1, key, -1, Self.transient) == SQLITE_OK,
              binding == SQLITE_OK, sqlite3_step(statement) == SQLITE_DONE else {
            throw MachunServiceError("本地数据库写入失败，数据未保存。")
        }
    }

    private func prepare(_ sql: String) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            sqlite3_finalize(statement)
            throw MachunServiceError("无法访问本地数据库。")
        }
        return statement
    }

    private func readError() -> MachunServiceError { MachunServiceError("无法读取本地数据库中的数据。") }
}

private struct MachunTokenStore {
    private let item: [String: Any]

    init(region: MachunWorkspaceRegion) {
        item = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.mak1ma.machun1cn",
            kSecAttrAccount as String: region == .cn ? "lxns-personal-token" : "lxns-personal-token-jp",
        ]
    }

    func read() throws -> String? {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data, let token = String(data: bytes, encoding: .utf8) else {
            throw MachunServiceError("无法从钥匙串读取落雪 Token。")
        }
        return token
    }

    func write(_ token: String) throws {
        let data = Data(token.utf8)
        let attributes = [kSecValueData as String: data]
        let result = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
        if result == errSecSuccess { return }
        if result == errSecItemNotFound {
            var entry = item
            entry[kSecValueData as String] = data
            entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            if SecItemAdd(entry as CFDictionary, nil) == errSecSuccess { return }
        }
        throw MachunServiceError("无法把落雪 Token 保存到钥匙串。")
    }

    func delete() throws {
        let result = SecItemDelete(item as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else {
            throw MachunServiceError("无法从钥匙串删除落雪 Token。")
        }
    }
}

struct MachunHTTPResponse: Sendable {
    let data: Data
    let status: Int
}

actor MachunHTTPClient {
    private let session: URLSession
    private let limit: Int

    init(timeout: TimeInterval, limit: Int, connections: Int) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        configuration.httpMaximumConnectionsPerHost = connections
        session = URLSession(configuration: configuration, delegate: MachunNoRedirect(), delegateQueue: nil)
        self.limit = limit
    }

    deinit { session.invalidateAndCancel() }

    func fetch(_ request: URLRequest) async throws -> MachunHTTPResponse {
        let (bytes, response) = try await session.bytes(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode == 429 {
            bytes.task.cancel()
            return MachunHTTPResponse(data: Data(), status: 429)
        }
        guard let http = response as? HTTPURLResponse, http.expectedContentLength <= Int64(limit) else {
            bytes.task.cancel()
            throw MachunServiceError("网络响应无效或超出大小限制。")
        }
        var data = Data()
        if http.expectedContentLength > 0 { data.reserveCapacity(Int(http.expectedContentLength)) }
        for try await byte in bytes {
            guard data.count < limit else {
                bytes.task.cancel()
                throw MachunServiceError("网络响应超出大小限制。")
            }
            data.append(byte)
        }
        return MachunHTTPResponse(data: data, status: http.statusCode)
    }
}

private final class MachunNoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
