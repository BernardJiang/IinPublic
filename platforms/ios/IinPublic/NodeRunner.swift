import Foundation
import NodeMobile

/// Boots the embedded Node (Gun P2P) runtime via nodejs-mobile on iOS.
final class NodeRunner {

    static let shared = NodeRunner()
    static let localPort: Int = {
        #if DEBUG && targetEnvironment(simulator)
        if let value = ProcessInfo.processInfo.environment["IINPUBLIC_LOCAL_PORT"],
           let port = Int(value), (1024...65535).contains(port) {
            return port
        }
        #endif
        return 8088
    }()
    static let localURL = URL(string: "http://127.0.0.1:\(localPort)")!
    static let localNodeToken = (0..<32).map { _ in
        String(format: "%02x", UInt8.random(in: .min ... .max))
    }.joined()

    private var started = false

    func start() {
        guard !started else { return }
        started = true

        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self = self else { return }
            autoreleasepool {  // Node.js runs forever on this thread so autorelease memory won't leak
                self.runNode()
            }
        }
    }

    private func runNode() {
        let fm = FileManager.default

        guard let projectDir = Bundle.main.resourceURL?.appendingPathComponent("nodejs-project") else {
            NSLog("[NodeRunner] app bundle resource directory is missing")
            return
        }
        let mainJS = projectDir.appendingPathComponent("main.js")
        guard fm.isReadableFile(atPath: mainJS.path) else {
            NSLog("[NodeRunner] bundled node project is missing")
            return
        }

        let supportDir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        // Keep the existing writable data path across installs and relaunches.
        let dataDir = supportDir.appendingPathComponent("nodejs-project/node-data")
        do {
            try fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
        } catch {
            NSLog("[NodeRunner] could not create the node data directory: \(error)")
            return
        }

        var hub = "https://www.iinpublic.com/gun"
        var portableCoreTests = false
        #if DEBUG && targetEnvironment(simulator)
        let environment = ProcessInfo.processInfo.environment
        hub = environment["IINPUBLIC_HUB_GUN_URL"] ?? hub
        portableCoreTests = environment["IINPUBLIC_E2E_PORTABLE_CORE"] == "1"
        #endif

        setenv("NODE_ENV", portableCoreTests ? "test" : "production", 1)
        setenv("IINPUBLIC_E2E_PORTABLE_CORE", portableCoreTests ? "1" : "0", 1)
        setenv("IINPUBLIC_PLATFORM", "ios", 1)
        setenv("IINPUBLIC_LOCAL_PORT", "\(NodeRunner.localPort)", 1)
        setenv("IINPUBLIC_HUB_GUN_URL", hub, 1)
        setenv("IINPUBLIC_DATA_DIR", dataDir.path, 1)
        setenv("IINPUBLIC_NODE_MODULES_ROOT", projectDir.appendingPathComponent("node_modules").path, 1)
        setenv("IINPUBLIC_CORE_TOKEN", Self.localNodeToken, 1)

        let args = ["node", mainJS.path]
        let cArgs = UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>.allocate(capacity: args.count + 1)
        for (i, arg) in args.enumerated() {
            cArgs[i] = strdup(arg)
        }
        cArgs[args.count] = nil

        node_start(Int32(args.count), cArgs)

        for i in 0..<args.count {
            free(cArgs[i])
        }
        cArgs.deallocate()
        NSLog("[NodeRunner] node_start returned")
    }
}
