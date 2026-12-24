// The smallest application that shows a page of this engine on a Mac: a window of its own, the view of the system in it, and
// nothing else. It is what the `desktop` profile measures: `web/scripts/load-profiles.mjs desktop` builds it, gives it an address
// and stops it once the page has said what it had to say.
import AppKit
import WebKit

final class Shell: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  let address: URL
  var window: NSWindow?

  init(_ address: URL) { self.address = address }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let frame = NSRect(x: 0, y: 0, width: 1920, height: 1080)
    let view = WKWebView(frame: frame, configuration: WKWebViewConfiguration())
    view.navigationDelegate = self
    let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    window.level = .floating
    window.makeKeyAndOrderFront(nil)
    self.window = window
    NSApp.activate(ignoringOtherApps: true)
    view.load(URLRequest(url: address))
  }

  // A page that does not come, or whose process ends, is told and not waited for.
  func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { leave(error.localizedDescription) }
  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { leave(error.localizedDescription) }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { leave("the process of the page ended") }
  private func leave(_ why: String) {
    FileHandle.standardError.write(Data((why + "\n").utf8))
    exit(1)
  }
}

guard CommandLine.arguments.count == 2, let address = URL(string: CommandLine.arguments[1]) else {
  FileHandle.standardError.write(Data("usage: shell ADDRESS\n".utf8))
  exit(2)
}
let shell = Shell(address)
let application = NSApplication.shared
application.setActivationPolicy(.regular)
application.delegate = shell
application.run()
