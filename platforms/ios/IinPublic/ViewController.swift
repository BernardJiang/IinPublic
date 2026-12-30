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
    private let connectivityBridge = AppleConnectivityBridge()
    private let custodyBridge = AppleCustodyBridge()

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.add(connectivityBridge, name: AppleConnectivityBridge.scriptName)
        config.userContentController.addScriptMessageHandler(custodyBridge, contentWorld: .page, name: AppleCustodyBridge.scriptName)
        config.userContentController.addScriptMessageHandler(LocalNodeBridge(), contentWorld: .page, name: LocalNodeBridge.scriptName)
        webView = WKWebView(frame: .zero, configuration: config)
        #if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["IINPUBLIC_SIMULATOR_EXCHANGE"] != nil {
            webView.navigationDelegate = self
        }
        #endif
        connectivityBridge.webView = webView
        view = webView
    }

    deinit {
        connectivityBridge.stop()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: AppleConnectivityBridge.scriptName)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: AppleCustodyBridge.scriptName, contentWorld: .page)
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: LocalNodeBridge.scriptName, contentWorld: .page)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        startupStatus.text = "Starting IinPublic…"
        startupStatus.numberOfLines = 0
        startupStatus.textAlignment = .center
        startupStatus.translatesAutoresizingMaskIntoConstraints = false
        webView.addSubview(startupStatus)
        NSLayoutConstraint.activate([
            startupStatus.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            startupStatus.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            startupStatus.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
        ])

        NodeRunner.shared.start()
        waitForNodeThenLoad()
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
                    self.startupStatus.removeFromSuperview()
                    self.webView.load(URLRequest(url: NodeRunner.localURL))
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

#if DEBUG && targetEnvironment(simulator)
extension ViewController: WKNavigationDelegate {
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
        webView.navigationDelegate = nil
        Task { @MainActor in
            do {
                let value = try await webView.callAsyncJavaScript(
                    "const runExchange = \(script)\nreturn await runExchange(JSON.parse(scenario));",
                    arguments: ["scenario": scenario], in: nil, contentWorld: .page
                )
                Self.writeExchangeResult(value)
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
}
#endif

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
