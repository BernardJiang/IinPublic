import UIKit
import WebKit

/// App links carry a local Talk reference. The page resolves it through the existing device graph.
final class AppleAppBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let scriptName = "iinpublicApp"
    private weak var controller: ViewController?
    private var pageReady = false
    private var pendingTalk: String?

    init(controller: ViewController) {
        self.controller = controller
    }

    private static func validTalkID(_ value: String) -> Bool {
        value.utf8.count <= 160 && value.range(of: #"\A[A-Za-z0-9][A-Za-z0-9_-]*\z"#, options: .regularExpression) != nil
    }

    func open(_ url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "iinpublic", parts.host == "talk", parts.user == nil,
              parts.password == nil, parts.port == nil, parts.query == nil, parts.fragment == nil,
              parts.path.hasPrefix("/") else { return }
        let id = String(parts.path.dropFirst())
        guard Self.validTalkID(id) else { return }
        if pageReady {
            controller?.deliverAppEvent("iinpublic-open-talk", detail: id)
        } else {
            pendingTalk = id
        }
    }

    func pageLoading() {
        pageReady = false
    }

    func updateTextScale() {
        guard pageReady, let controller else { return }
        controller.deliverAppEvent("iinpublic-text-scale", detail: controller.textScale)
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard frame.isMainFrame, origin.protocol == "http", origin.host == NodeRunner.localURL.host,
              origin.port == NodeRunner.localPort, let controller,
              let request = message.body as? [String: Any], let action = request["action"] as? String else {
            replyHandler(nil, "App request denied")
            return
        }
        switch action {
        case "ready":
            pageReady = true
            let talkID = pendingTalk
            pendingTalk = nil
            replyHandler(["talkId": talkID ?? "", "textScale": controller.textScale], nil)
        case "shareTalk":
            guard let id = request["talkId"] as? String, Self.validTalkID(id),
                  let url = URL(string: "iinpublic://talk/" + id) else {
                replyHandler(false, nil)
                return
            }
            let anchor: CGRect?
            if let box = request["anchor"] as? [Double], box.count == 4, box.allSatisfy({ $0.isFinite }),
               box[2] > 0, box[3] > 0 {
                anchor = CGRect(x: box[0], y: box[1], width: box[2], height: box[3])
            } else {
                anchor = nil
            }
            replyHandler(controller.presentShare(url, anchor: anchor), nil)
        default:
            replyHandler(nil, "Unknown app request")
        }
    }
}
