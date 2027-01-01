import UIKit
import WebKit

/// Loads the reused web SPA in a WKWebView from the local embedded node.
///
/// The WebView is UI-only; the Node process is the actual Gun P2P peer. This
/// sidesteps WKWebView's limited WebRTC support — the mesh/transport lives in
/// Node, the WebView just renders the existing browser UI over loopback.
final class ViewController: UIViewController {

    private var webView: WKWebView!
    private let startupStatus = UILabel()
    private let startupView = UIStackView()
    private let connectivityBridge = AppleConnectivityBridge()
    private let custodyBridge = AppleCustodyBridge()
    private lazy var appBridge = AppleAppBridge(controller: self)

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.add(connectivityBridge, name: AppleConnectivityBridge.scriptName)
        config.userContentController.addScriptMessageHandler(custodyBridge, contentWorld: .page, name: AppleCustodyBridge.scriptName)
        config.userContentController.addScriptMessageHandler(LocalNodeBridge(), contentWorld: .page, name: LocalNodeBridge.scriptName)
        config.userContentController.addScriptMessageHandler(appBridge, contentWorld: .page, name: AppleAppBridge.scriptName)
        webView = WKWebView(frame: .zero, configuration: config)
        // The page scrolls its own panels. Keep UIKit from panning the whole shell above the keyboard.
        webView.scrollView.isScrollEnabled = false
        webView.navigationDelegate = self
        connectivityBridge.webView = webView
        let container = UIView()
        container.backgroundColor = .systemBackground
        let keyboard = container.keyboardLayoutGuide
        if #available(iOS 17.0, *) {
            keyboard.usesBottomSafeArea = false
        }
        webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.bottomAnchor.constraint(equalTo: keyboard.topAnchor),
        ])
        view = container
    }

    func openTalkLink(_ url: URL) {
        appBridge.open(url)
    }

    var textScale: Double {
        Double(UIFontMetrics(forTextStyle: .body).scaledValue(for: 16, compatibleWith: traitCollection) / 16)
    }

    func deliverAppEvent(_ event: String, detail: Any) {
        guard webView?.url?.host == NodeRunner.localURL.host,
              webView.url?.port == NodeRunner.localPort,
              webView.url?.scheme == "http" else { return }
        webView.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent(event, { detail }));",
            arguments: ["event": event, "detail": detail], in: nil, in: .page, completionHandler: nil
        )
    }

    @discardableResult
    func presentShare(_ url: URL, anchor: CGRect? = nil) -> Bool {
        guard viewIfLoaded?.window != nil, presentedViewController == nil else { return false }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            let bounds = webView.bounds
            let visibleAnchor = anchor?.intersection(bounds)
            popover.sourceView = webView
            popover.sourceRect = visibleAnchor.flatMap { $0.isEmpty || $0.isNull ? nil : $0 }
                ?? CGRect(x: bounds.midX, y: bounds.midY, width: 1, height: 1)
        }
        present(sheet, animated: true)
        return true
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        guard size.width != view.bounds.width else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new Event('iinpublic-width-will-change'))")
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in
            self?.webView.evaluateJavaScript("window.dispatchEvent(new Event('iinpublic-width-did-change'))")
        }
    }

    deinit {
        connectivityBridge.stop()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: AppleConnectivityBridge.scriptName)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: AppleCustodyBridge.scriptName, contentWorld: .page)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: LocalNodeBridge.scriptName, contentWorld: .page)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: AppleAppBridge.scriptName, contentWorld: .page)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        startupStatus.text = "Starting IinPublic…"
        startupStatus.numberOfLines = 0
        startupStatus.textAlignment = .center
        startupStatus.font = .preferredFont(forTextStyle: .body)
        startupStatus.adjustsFontForContentSizeCategory = true
        let logo = UIImageView(image: UIImage(named: "LaunchLogo"))
        logo.isAccessibilityElement = false
        startupView.axis = .vertical
        startupView.alignment = .center
        startupView.spacing = 16
        startupView.addArrangedSubview(logo)
        startupView.addArrangedSubview(startupStatus)
        startupView.translatesAutoresizingMaskIntoConstraints = false
        webView.addSubview(startupView)
        NSLayoutConstraint.activate([
            startupView.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            startupView.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            startupView.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
        ])
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
                self.appBridge.updateTextScale()
            }
        }

        NodeRunner.shared.start()
        waitForNodeThenLoad()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if #unavailable(iOS 17.0),
           previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory {
            appBridge.updateTextScale()
        }
    }

    private func waitForNodeThenLoad(deadline: Date = Date().addingTimeInterval(20)) {
        let url = NodeRunner.localURL.appendingPathComponent("health")
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            let status = data.flatMap { try? JSONDecoder().decode(NodeHealth.self, from: $0).status }
            let healthy = (response as? HTTPURLResponse)?.statusCode == 200 && status == "ok"
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if healthy {
                    self.startupView.removeFromSuperview()
                    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
                    let pageURL = NodeRunner.localURL.appending(queryItems: [
                        URLQueryItem(name: "native_platform", value: "ios"),
                        URLQueryItem(name: "app_version", value: version),
                    ])
                    self.webView.load(URLRequest(url: pageURL))
                } else if Date() < deadline {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                        self?.waitForNodeThenLoad(deadline: deadline)
                    }
                } else {
                    self.startupStatus.text = "IinPublic couldn’t start. Close and reopen the app to try again."
                }
            }
        }.resume()
    }

    private struct NodeHealth: Decodable {
        let status: String
    }
}

extension ViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        appBridge.pageLoading()
    }

    #if DEBUG && targetEnvironment(simulator)
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, url.scheme == "http", url.host == NodeRunner.localURL.host,
              url.port == NodeRunner.localPort, url.path.isEmpty || url.path == "/",
              let scenario = ProcessInfo.processInfo.environment["IINPUBLIC_SIMULATOR_EXCHANGE"] else { return }
        guard let fixture = Bundle.main.url(forResource: "simulator-exchange", withExtension: "js",
                                           subdirectory: "nodejs-project/device-tests"),
              let script = try? String(contentsOf: fixture, encoding: .utf8) else {
            Self.writeExchangeResult(["error": "Simulator exchange fixture is missing"])
            return
        }
        Task { @MainActor in
            do {
                let value = try await webView.callAsyncJavaScript(
                    "const runExchange = \(script)\nreturn await runExchange(JSON.parse(scenario));",
                    arguments: ["scenario": scenario], in: nil, contentWorld: .page
                )
                Self.writeExchangeResult(value ?? ["error": "Simulator exchange fixture returned no result"])
            } catch {
                Self.writeExchangeResult(["error": "WebView exchange fixture failed: \(error.localizedDescription)"])
            }
        }
    }

    private static func writeExchangeResult(_ value: Any) {
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let json = String(data: data, encoding: .utf8) else { return }
        FileHandle.standardOutput.write(Data("[ios-exchange] \(json)\n".utf8))
    }
    #endif
}

private final class LocalNodeBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let scriptName = "iinpublicLocalNode"

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard frame.isMainFrame, origin.protocol == "http", origin.host == NodeRunner.localURL.host,
              origin.port == NodeRunner.localPort, message.body as? String == "token" else {
            replyHandler(nil, "local-node-request-denied")
            return
        }
        replyHandler(NodeRunner.localNodeToken, nil)
    }
}
