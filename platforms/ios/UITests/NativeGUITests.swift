import UIKit
import XCTest

final class NativeGUITests: XCTestCase {
    private let app = XCUIApplication()
    private var web: XCUIElement { app.webViews.firstMatch }
    private var close: XCUIElement { web.buttons["Close"].firstMatch }
    private var keyboard: XCUIElement { app.keyboards.firstMatch }

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    }

    override func tearDown() {
        app.terminate()
        XCUIDevice.shared.orientation = .portrait
    }

    func testLaunchAndTabAccessibility() {
        start()
        for title in ["Places", "Contacts", "Talks", "Me", "Settings"] {
            let button = tab(title)
            XCTAssertTrue(button.isHittable, title + " should have an accessible, visible button")
            button.tap()
        }
        // iOS 18 once left an empty band as tall as the status bar and home bar together below the tabs.
        XCTAssertLessThan(web.frame.maxY - tab("Settings").frame.maxY, 60, "The tab bar should reach the bottom of the screen")
    }

    func testTabBarAndEditorAfterIPadWindowResize() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Window resizing requires an iPad")
        start()
        let original = web.frame
        let corner = app.coordinate(withNormalizedOffset: CGVector(dx: 0.985, dy: 0.993))
        let compact = corner.withOffset(CGVector(dx: -original.width * 0.25, dy: -original.height * 0.12))
        corner.press(forDuration: 0.12, thenDragTo: compact)

        let resized = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            self.web.frame.width < original.width * 0.9
        }, object: nil)
        let didResize = XCTWaiter.wait(for: [resized], timeout: 5) == .completed
        try XCTSkipUnless(didResize, "Enable Windowed Apps on the simulator to exercise resizing")
        defer {
            let compactCorner = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.985, dy: 0.993))
            let restored = compactCorner.withOffset(CGVector(
                dx: original.width - self.web.frame.width,
                dy: original.height - self.web.frame.height
            ))
            compactCorner.press(forDuration: 0.12, thenDragTo: restored)
        }

        for title in ["Places", "Contacts", "Talks", "Me", "Settings"] {
            XCTAssertTrue(tab(title).isHittable, title + " should fit in the compact window")
        }
        XCTAssertTrue(openNewTalk().isHittable)
        XCTAssertTrue(web.buttons["Create"].firstMatch.isHittable)
        close.tap()
    }

    func testEditorKeepsDraftThroughKeyboardAndRotation() {
        start()
        let field = openNewTalk()
        field.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        field.typeText("Simulator keyboard draft")
        let portraitWidth = app.frame.width
        XCUIDevice.shared.orientation = .landscapeLeft
        let rotated = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            self.app.frame.width > portraitWidth
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [rotated], timeout: 8), .completed)
        XCTAssertTrue(keyboard.exists)
        XCTAssertEqual(field.value as? String, "Simulator keyboard draft")
    }

    func testCreateShareAndOpenTalkOnWarmAndColdLaunch() {
        start()
        let title = "Simulator link " + UUID().uuidString.prefix(8)
        createTalk(title)
        openTalkPage(title)
        let share = web.buttons["Share Talk link"]
        XCTAssertTrue(share.waitForExistence(timeout: 12))
        share.tap()
        let copy = action("Copy", under: app)
        XCTAssertTrue(copy.waitForExistence(timeout: 12), "The system share sheet should open on iPhone and iPad")
        copy.tap()
        backFromTalk()
        let field = openNewTalk()
        field.tap()
        field.press(forDuration: 1)
        let paste = action("Paste", under: app)
        XCTAssertTrue(paste.waitForExistence(timeout: 7))
        paste.tap()
        guard let text = field.value as? String, let value = URL(string: text),
              value.scheme == "iinpublic", value.host == "talk" else {
            return XCTFail("The share sheet did not copy an IinPublic Talk link")
        }
        close.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        app.open(value)
        XCTAssertTrue(share.waitForExistence(timeout: 15))
        XCTAssertTrue(web.staticTexts[title].firstMatch.exists)

        app.terminate()
        app.open(value)
        XCTAssertTrue(share.waitForExistence(timeout: 35))
        XCTAssertTrue(web.staticTexts[title].firstMatch.exists)
    }

    func testFilesPickCancelAndSaveAttachment() {
        start()
        let title = "Simulator file " + UUID().uuidString.prefix(8)
        let field = openNewTalk()
        field.tap()
        field.typeText(title)
        dismissKeyboardIfOpen()
        openFileChoices()
        let choose = action("Choose Files?", under: app)
        XCTAssertTrue(choose.waitForExistence(timeout: 6))
        choose.tap()
        let cancel = app.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 7))
        cancel.tap()
        XCTAssertTrue(cancel.waitForNonExistence(timeout: 7))
        XCTAssertTrue(web.buttons["Photo or file"].firstMatch.waitForExistence(timeout: 5))

        openFileChoices()
        XCTAssertTrue(choose.waitForExistence(timeout: 6))
        choose.tap()
        let browse = action("Browse", under: app)
        let onDevice = action("On My (iPhone|iPad)", under: app)
        let file = app.cells.matching(NSPredicate(format: "label CONTAINS[c] %@", "IinPublicUITestAttachment")).firstMatch
        if !file.exists {
            if !onDevice.exists && browse.exists { browse.firstMatch.tap() }
            if onDevice.exists { onDevice.tap() }
        }
        XCTAssertTrue(file.waitForExistence(timeout: 12), "The test document must be staged in local Files")
        file.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        let open = app.buttons["Open"].firstMatch
        if open.exists && open.isHittable { open.tap() }
        XCTAssertTrue(web.buttons["IinPublicUITestAttachment.txt"].firstMatch.waitForExistence(timeout: 10))
        saveTalk()
        openTalkPage(title)
        XCTAssertTrue(web.buttons["Share Talk link"].waitForExistence(timeout: 10))
    }

    func testPhotoLibrarySelectsAnAttachment() {
        start()
        _ = openNewTalk()
        openFileChoices()
        let library = action("Photo Library", under: app)
        XCTAssertTrue(library.waitForExistence(timeout: 7))
        library.tap()
        let byPhotoLabel = NSPredicate(format: "label BEGINSWITH[c] %@", "Photo,")
        let image = app.images.matching(byPhotoLabel).firstMatch
        let photo = image.waitForExistence(timeout: 8) ? image : app.cells.matching(byPhotoLabel).firstMatch
        XCTAssertTrue(photo.waitForExistence(timeout: 12), "The test photo must be staged in the simulator library")
        // On iOS 26 XCTest finds no hit point for a photo in Apple's picker, so tap its position.
        photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let selected = web.buttons.matching(NSPredicate(format: "label MATCHES[c] %@", ".*\\.(png|jpe?g|heic)")).firstMatch
        let confirm = app.buttons.matching(NSPredicate(format: "label MATCHES[c] %@", "Add|Done|Confirm")).firstMatch
        // Recent Photos pickers show a review sheet before returning the selected item.
        for _ in 0..<2 where !selected.exists {
            if confirm.waitForExistence(timeout: 4) && confirm.isHittable { confirm.tap() }
        }
        XCTAssertTrue(selected.waitForExistence(timeout: 12), "The chosen photo should be attached to the Talk")
    }

    private func start() {
        app.launch()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let allow = springboard.buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 4) { allow.tap() }
        let siteAllow = app.alerts.buttons["Allow"].firstMatch
        if siteAllow.waitForExistence(timeout: 4) { siteAllow.tap() }
        let cancel = web.buttons["Cancel"].firstMatch
        if cancel.exists && cancel.isHittable { cancel.tap() }
        if close.waitForExistence(timeout: 5) && close.isHittable { close.tap() }
        if cancel.exists && cancel.isHittable { cancel.tap() }
        let talks = tab("Talks")
        XCTAssertTrue(talks.waitForExistence(timeout: 12), "The first-run dialogs should leave the tab bar available")
    }

    private func tab(_ title: String) -> XCUIElement {
        let label = "^(?:[0-9]+ )?" + title + "(?: [0-9]+)?$"
        return web.buttons.matching(NSPredicate(format: "label MATCHES[c] %@", label)).firstMatch
    }

    private func action(_ regex: String, under root: XCUIElement) -> XCUIElement {
        root.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES[c] %@", regex)).firstMatch
    }

    private func openNewTalk() -> XCUIElement {
        tab("Talks").tap()
        let create = web.buttons["Create talk"]
        XCTAssertTrue(create.waitForExistence(timeout: 10))
        create.tap()
        let field = web.textFields.matching(NSPredicate(format: "placeholderValue CONTAINS[c] %@", "Coffee, Tennis, Jobs")).firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        return field
    }

    private func dismissKeyboardIfOpen() {
        if !keyboard.exists { return }
        let done = app.buttons["Done"].firstMatch
        if done.exists && done.isHittable { done.tap() }
    }

    private func createTalk(_ title: String) {
        let field = openNewTalk()
        field.tap()
        field.typeText(title)
        dismissKeyboardIfOpen()
        saveTalk()
    }

    private func saveTalk() {
        let create = web.buttons.matching(NSPredicate(format: "label == %@", "Create")).firstMatch
        XCTAssertTrue(create.isHittable)
        create.tap()
        XCTAssertTrue(create.waitForNonExistence(timeout: 15))
    }

    private func openTalkPage(_ title: String) {
        let row = web.buttons.matching(NSPredicate(format: "label ENDSWITH[c] %@", ": " + title)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15), "The authored Talk should appear in the Talks list")
        row.tap()
    }

    private func backFromTalk() {
        let back = web.buttons["Back to where you came from"].firstMatch
        XCTAssertTrue(back.isHittable)
        back.tap()
    }

    private func openFileChoices() {
        let file = web.buttons["Photo or file"].firstMatch
        if !file.exists {
            let options = action("More Talk options", under: web)
            XCTAssertTrue(options.waitForExistence(timeout: 5))
            options.tap()
        }
        for _ in 0..<4 where !file.isHittable {
            web.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(file.isHittable)
        file.tap()
    }
}
