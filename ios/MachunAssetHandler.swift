import Foundation
import OSLog
import WebKit

@MainActor
final class MachunAssetHandler: NSObject, WKURLSchemeHandler {
    static let origin = URL(string: "machun://app/")!
    private static let root = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true)

    private var imageDirectories: [String: URL] = [:]

    // Multiple scenes share a single background extraction. A failed pack only affects its images.
    private static let images = Task.detached(priority: .userInitiated) { [root] in
        let source = root.appendingPathComponent("image-packs", isDirectory: true)
        let cache = URL.cachesDirectory.appendingPathComponent("MachunImages", isDirectory: true)
        var directories: [String: URL] = [:]
        for name in ["jackets", "trophies"] {
            do {
                directories[name] = try MachunImagePack.prepare(name, source: source, cache: cache)
            } catch {
                Logger().error("Image pack \(name, privacy: .public) failed (\((error as NSError).code, privacy: .public))")
            }
        }
        return directories
    }

    func prepareImages() async {
        imageDirectories = await Self.images.value
    }

    static func isLocal(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "machun" && url.host == "app"
            && url.user == nil && url.password == nil && url.port == nil
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, Self.isLocal(url),
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath.removingPercentEncoding,
              !path.contains("\\"), !path.utf8.contains(0) else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let components = path.split(separator: "/", omittingEmptySubsequences: true)
        guard components.first?.lowercased() != "image-packs", components.allSatisfy({ $0 != "." && $0 != ".." }) else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let root: URL
        let relative: String
        if let folder = components.first, let images = imageDirectories[String(folder)] {
            guard components.count == 2, components[1].hasSuffix(".webp") else {
                task.didFailWithError(URLError(.badURL))
                return
            }
            root = images
            relative = String(components[1])
        } else {
            root = Self.root
            relative = components.isEmpty ? "index.html" : components.joined(separator: "/")
        }
        let asset = root.appendingPathComponent(relative).resolvingSymlinksInPath()
        guard asset.path.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
              let mime = Self.mimeTypes[asset.pathExtension.lowercased()],
              let data = try? Data(contentsOf: asset, options: .mappedIfSafe) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        send(data, mime: mime, url: url, to: task)
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    private func send(_ data: Data, mime: String, url: URL, to task: any WKURLSchemeTask) {
        var headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
        ]
        if mime.hasPrefix("text/html") {
            headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'"
        }
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "json": "application/json", "png": "image/png", "jpeg": "image/jpeg", "jpg": "image/jpeg",
        "svg": "image/svg+xml", "webp": "image/webp", "woff2": "font/woff2",
    ]
}
