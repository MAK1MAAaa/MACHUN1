import UIKit
import WebKit

private struct PortalFailure: Error {
    let code: String
    let message: String

    static let unavailable = Self(code: "SERVICE_ERROR", message: "无法打开来源网页，请稍后重试。")
    static let loginRequired = Self(code: "AUTH_REQUIRED", message: "请在来源网页完成登录后再确认。")
    static let busy = Self(code: "BUSY", message: "该来源正在处理，请等待完成。")
}

private enum PortalSource: String {
    case munet, rin, otogame

    var title: String {
        switch self {
        case .munet: "MuNET"
        case .rin: "Rin服"
        case .otogame: "大饼"
        }
    }

    var loginURL: URL {
        switch self {
        case .munet: URL(string: "https://portal.mumur.net/user")!
        case .rin: URL(string: "https://portal.naominet.live/")!
        case .otogame: URL(string: "https://u.otogame.net/auth/login")!
        }
    }

    func contains(_ url: URL?) -> Bool {
        guard let url else { return false }
        return Self.isHTTPS(url) && url.host == loginURL.host
    }

    static func isHTTPS(_ url: URL) -> Bool {
        url.scheme == "https" && url.host != nil && url.user == nil && url.password == nil
            && (url.port == nil || url.port == 443)
    }
}

private struct PortalIdentity: Codable {
    let id: String
    let label: String
    let cardId: String?

    init?(value: Any) {
        guard let value = value as? [String: Any],
              let id = value["id"] as? String, !id.isEmpty,
              let label = value["label"] as? String, !label.isEmpty else { return nil }
        if let cardId = value["cardId"], !(cardId is String) { return nil }
        self.id = id
        self.label = label
        cardId = value["cardId"] as? String
    }

    var value: [String: Any] {
        var result: [String: Any] = ["id": id, "label": label]
        if let cardId { result["cardId"] = cardId }
        return result
    }
}

private struct PortalBinding: Codable {
    let profile: UUID
    let identity: PortalIdentity
}

@MainActor
final class MachunPortalSources {
    weak var presenter: UIViewController?

    private final class Login {
        let source: PortalSource
        let profile: UUID
        let session: PortalSession
        let continuation: CheckedContinuation<PortalIdentity?, Never>
        weak var navigation: UINavigationController?

        init(source: PortalSource, profile: UUID, session: PortalSession,
             continuation: CheckedContinuation<PortalIdentity?, Never>) {
            self.source = source
            self.profile = profile
            self.session = session
            self.continuation = continuation
        }
    }

    private static let preferencePrefix = "jpPortalBinding."
    private var login: Login?
    private var busy: Set<PortalSource> = []

    func perform(operation: String, params: [String: Any]) async -> [String: Any] {
        do {
            guard params.count == 1, let name = params["source"] as? String,
                  let source = PortalSource(rawValue: name) else {
                throw PortalFailure(code: "INVALID_REQUEST", message: "来源请求无效。")
            }
            let result: Any
            switch operation {
            case "portal.identity":
                result = binding(for: source)?.identity.value as Any? ?? NSNull()
            case "portal.bind":
                result = try await bind(source)?.value as Any? ?? NSNull()
            case "portal.cancel":
                if let login, login.source == source { finish(login, identity: nil) }
                result = true
            case "portal.unbind":
                try await unbind(source)
                result = true
            case "portal.sync":
                result = try await sync(source)
            default:
                throw PortalFailure(code: "NOT_FOUND", message: "该来源操作不可用。")
            }
            return ["ok": true, "value": result]
        } catch let failure as PortalFailure {
            return ["ok": false, "code": failure.code, "error": failure.message]
        } catch {
            return ["ok": false, "code": PortalFailure.unavailable.code, "error": PortalFailure.unavailable.message]
        }
    }

    private func binding(for source: PortalSource) -> PortalBinding? {
        guard let data = UserDefaults.standard.data(forKey: Self.preferencePrefix + source.rawValue) else { return nil }
        return try? JSONDecoder().decode(PortalBinding.self, from: data)
    }

    private func bind(_ source: PortalSource) async throws -> PortalIdentity? {
        guard login == nil, !busy.contains(source) else { throw PortalFailure.busy }
        guard let presenter, presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil else {
            throw PortalFailure.unavailable
        }
        let profile = UUID()
        let session = try PortalSession(source: source, profile: profile, interactive: true)
        return await withCheckedContinuation { continuation in
            let attempt = Login(source: source, profile: profile, session: session, continuation: continuation)
            let page = UIViewController()
            page.title = source.title
            page.navigationItem.prompt = source.loginURL.host
            page.view.backgroundColor = .systemBackground
            page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self, weak attempt] _ in
                if let attempt { self?.finish(attempt, identity: nil) }
            })
            page.navigationItem.rightBarButtonItem = UIBarButtonItem(title: "确认绑定", primaryAction: UIAction { [weak self, weak attempt, weak page] _ in
                guard let self, let attempt, let page else { return }
                page.navigationItem.rightBarButtonItem?.isEnabled = false
                Task { await self.confirm(attempt, on: page) }
            })
            session.hostChanged = { [weak page] host in page?.navigationItem.prompt = host }
            session.loginLoadFailed = { [weak page, weak session] in
                guard let page, page.viewIfLoaded?.window != nil, page.presentedViewController == nil else { return }
                let alert = UIAlertController(title: "无法打开来源网页", message: nil, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "关闭", style: .cancel))
                alert.addAction(UIAlertAction(title: "重试", style: .default) { _ in session?.retryLogin() })
                page.present(alert, animated: true)
            }
            session.mount(in: page.view)
            let navigation = UINavigationController(rootViewController: page)
            navigation.modalPresentationStyle = .pageSheet
            navigation.isModalInPresentation = true
            attempt.navigation = navigation
            login = attempt
            presenter.present(navigation, animated: true) { [weak attempt] in attempt?.session.openLogin() }
        }
    }

    private func confirm(_ attempt: Login, on page: UIViewController) async {
        do {
            let identity = try await attempt.session.identify()
            guard login === attempt else { return }
            let previous = binding(for: attempt.source)
            let saved = PortalBinding(profile: attempt.profile, identity: identity)
            let data = try JSONEncoder().encode(saved)
            UserDefaults.standard.set(data, forKey: Self.preferencePrefix + attempt.source.rawValue)
            finish(attempt, identity: identity)
            if let previous { discard(previous.profile) }
        } catch {
            guard login === attempt else { return }
            page.navigationItem.rightBarButtonItem?.isEnabled = true
            let message = (error as? PortalFailure)?.message ?? PortalFailure.unavailable.message
            let alert = UIAlertController(title: "尚未完成绑定", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "确定", style: .default))
            page.present(alert, animated: true)
        }
    }

    private func finish(_ attempt: Login, identity: PortalIdentity?) {
        guard login === attempt else { return }
        login = nil
        attempt.session.close()
        attempt.navigation?.dismiss(animated: true)
        attempt.continuation.resume(returning: identity)
        if identity == nil { discard(attempt.profile) }
    }

    private func discard(_ profile: UUID) {
        Task {
            // WebKit can briefly retain the closed web view while finishing a pending callback.
            for _ in 0..<3 {
                do {
                    try await WKWebsiteDataStore.remove(forIdentifier: profile)
                    return
                } catch {
                    try? await Task.sleep(for: .milliseconds(200))
                }
            }
        }
    }

    private func unbind(_ source: PortalSource) async throws {
        guard login?.source != source, busy.insert(source).inserted else { throw PortalFailure.busy }
        defer { busy.remove(source) }
        if let saved = binding(for: source) {
            do {
                try await WKWebsiteDataStore.remove(forIdentifier: saved.profile)
            } catch {
                throw PortalFailure(code: "STORAGE_ERROR", message: "无法清除来源的网页会话，请重试。")
            }
        }
        UserDefaults.standard.removeObject(forKey: Self.preferencePrefix + source.rawValue)
    }

    private func sync(_ source: PortalSource) async throws -> Any {
        guard let saved = binding(for: source) else { throw PortalFailure.loginRequired }
        guard let presenter else { throw PortalFailure.unavailable }
        guard login?.source != source, busy.insert(source).inserted else { throw PortalFailure.busy }
        defer { busy.remove(source) }
        let session = try PortalSession(source: source, profile: saved.profile, interactive: false)
        session.mount(in: presenter.view)
        defer { session.close() }
        try await session.openForSync()
        return try await session.run(action: "scores", identity: saved.identity)
    }
}

@MainActor
private final class PortalSession: NSObject, WKNavigationDelegate, WKUIDelegate {
    private static let contentWorld = WKContentWorld.world(name: "MachunPortalAdapter")
    private let source: PortalSource
    private let interactive: Bool
    private var webViews: [WKWebView] = []
    private var viewConstraints: [NSLayoutConstraint] = []
    private weak var host: UIView?
    private var loadContinuation: CheckedContinuation<Void, Error>?
    private var timeout: Task<Void, Never>?
    var hostChanged: ((String?) -> Void)?
    var loginLoadFailed: (() -> Void)?

    init(source: PortalSource, profile: UUID, interactive: Bool) throws {
        guard let url = Bundle.main.url(forResource: "portal-adapter", withExtension: "js", subdirectory: "www"),
              let script = try? String(contentsOf: url, encoding: .utf8) else {
            throw PortalFailure(code: "SERVICE_ERROR", message: "当前安装包缺少日服网页适配器。")
        }
        self.source = source
        self.interactive = interactive
        super.init()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: profile)
        let allowedHost = source.loginURL.host!
        // No native message handlers are installed in a portal view.
        configuration.userContentController.addUserScript(WKUserScript(
            source: "{ if (location.origin === 'https://\(allowedHost)') { \(script)\n } }",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.contentWorld
        ))
        add(WKWebView(frame: .zero, configuration: configuration))
    }

    func mount(in view: UIView) {
        host = view
        showLast()
    }

    private func add(_ browser: WKWebView) {
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.allowsBackForwardNavigationGestures = interactive
        webViews.append(browser)
        showLast()
    }

    private func showLast() {
        guard let host, let browser = webViews.last else { return }
        NSLayoutConstraint.deactivate(viewConstraints)
        for view in webViews where view !== browser { view.removeFromSuperview() }
        if interactive {
            browser.translatesAutoresizingMaskIntoConstraints = false
            host.addSubview(browser)
            let safeArea = host.safeAreaLayoutGuide
            viewConstraints = [
                browser.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
                browser.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor),
                browser.topAnchor.constraint(equalTo: safeArea.topAnchor),
                browser.bottomAnchor.constraint(equalTo: host.keyboardLayoutGuide.topAnchor),
            ]
            NSLayoutConstraint.activate(viewConstraints)
        } else {
            browser.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
            browser.alpha = 0.01
            browser.isUserInteractionEnabled = false
            browser.accessibilityElementsHidden = true
            host.insertSubview(browser, at: 0)
        }
        hostChanged?(browser.url?.host ?? source.loginURL.host)
    }

    func openLogin() {
        webViews.first?.load(URLRequest(url: source.loginURL))
    }

    func retryLogin() {
        webViews.last?.load(URLRequest(url: source.loginURL))
    }

    func openForSync() async throws {
        try await withCheckedThrowingContinuation { continuation in
            loadContinuation = continuation
            timeout = Task { [weak self] in
                try? await Task.sleep(for: .seconds(30))
                if !Task.isCancelled { self?.loadFinished(.failure(PortalFailure.unavailable)) }
            }
            openLogin()
        }
    }

    func identify() async throws -> PortalIdentity {
        let value = try await run(action: "identify", identity: nil)
        guard let identity = PortalIdentity(value: value) else { throw PortalFailure.unavailable }
        return identity
    }

    func run(action: String, identity: PortalIdentity?) async throws -> Any {
        guard let browser = webViews.reversed().first(where: { source.contains($0.url) && !$0.isLoading }) else {
            throw PortalFailure.loginRequired
        }
        let nativeArguments: [String: Any] = [
            "portalOrigin": "https://\(source.loginURL.host!)",
            "source": source.rawValue, "action": action, "identity": identity?.value as Any? ?? NSNull(),
        ]
        let value: Any?
        do {
            value = try await browser.callAsyncJavaScript(
                "if (location.origin !== portalOrigin || !globalThis.machunPortal) return {ok:false,code:'AUTH_REQUIRED'}; return await globalThis.machunPortal.run(source, action, identity);",
                arguments: nativeArguments, in: nil, contentWorld: Self.contentWorld
            )
        } catch {
            throw PortalFailure.unavailable
        }
        guard let envelope = value as? [String: Any], let ok = envelope["ok"] as? Bool else {
            throw PortalFailure.unavailable
        }
        guard ok else {
            let code = envelope["code"] as? String ?? "SERVICE_ERROR"
            if code == "AUTH_REQUIRED" { throw PortalFailure.loginRequired }
            if code == "IDENTITY_CHANGED" {
                throw PortalFailure(code: code, message: "登录账号或绑定卡已变化，请重新绑定后同步。")
            }
            throw PortalFailure(code: code, message: envelope["error"] as? String ?? PortalFailure.unavailable.message)
        }
        guard let result = envelope["value"] else { throw PortalFailure.unavailable }
        return result
    }

    func close() {
        loadFinished(.failure(PortalFailure.unavailable))
        NSLayoutConstraint.deactivate(viewConstraints)
        viewConstraints.removeAll()
        for browser in webViews {
            browser.stopLoading()
            browser.navigationDelegate = nil
            browser.uiDelegate = nil
            browser.removeFromSuperview()
        }
        webViews.removeAll()
    }

    private func loadFinished(_ result: Result<Void, Error>) {
        guard let continuation = loadContinuation else { return }
        loadContinuation = nil
        timeout?.cancel()
        timeout = nil
        continuation.resume(with: result)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.absoluteString == "about:blank", interactive { return .allow }
        guard PortalSource.isHTTPS(url) else { return .cancel }
        if !interactive && action.targetFrame?.isMainFrame == true && !source.contains(url) {
            loadFinished(.failure(PortalFailure.loginRequired))
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === webViews.last { hostChanged?(webView.url?.host) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === webViews.last { hostChanged?(webView.url?.host) }
        if !interactive { loadFinished(source.contains(webView.url) ? .success(()) : .failure(PortalFailure.loginRequired)) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(in: webView, error: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFailed(in: webView, error: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        navigationFailed(in: webView)
    }

    private func navigationFailed(in browser: WKWebView, error: Error? = nil) {
        if !interactive {
            loadFinished(.failure(PortalFailure.unavailable))
        } else if browser === webViews.last, (error as NSError?)?.code != NSURLErrorCancelled {
            loginLoadFailed?()
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard interactive, action.targetFrame == nil, webViews.count < 4,
              let url = action.request.url,
              url.absoluteString == "about:blank" || PortalSource.isHTTPS(url) else { return nil }
        let popup = WKWebView(frame: .zero, configuration: configuration)
        add(popup)
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        guard webView !== webViews.first, let index = webViews.firstIndex(of: webView) else { return }
        webViews.remove(at: index)
        webView.removeFromSuperview()
        showLast()
    }
}
