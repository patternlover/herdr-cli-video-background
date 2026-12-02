// Tells the player whether any window of the terminal app is visible on an
// awake display: not minimized, hidden, on another Space, covered by other
// windows, or behind the lock screen or screen saver. A window behind which
// you only clicked the desktop, or one on a second display, is visible.
//
//   visibility <pid> [intervalMs]   prints 1 or 0 on every change
//   visibility <pid> --once         prints one JSON line with the details
//
// Uses only window owner, layer, alpha and bounds: no Screen Recording
// permission needed (window titles are never read). Exits when its parent dies.
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count > 1, let pid = Int32(args[1]) else {
  FileHandle.standardError.write("usage: visibility <pid> [intervalMs|--once]\n".data(using: .utf8)!)
  exit(2)
}
let once = args.contains("--once")
let interval = (args.count > 2 ? Double(args[2]) : nil) ?? 1000

// Normal windows (layer 0) cover what is below them, and so do the screen
// saver and the lock screen shield (layers >= 1000). Dock, menu bar,
// notifications and popups (layers 1...999) are small or transient: ignored.
func covers(layer: Int) -> Bool { layer == 0 || layer >= 1000 }

func screenLocked() -> Bool {
  guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return d["CGSSessionScreenIsLocked"] as? Bool ?? false
}

// Bounds of the awake displays, read once per check.
func awakeDisplays() -> [CGRect] {
  var ids = [CGDirectDisplayID](repeating: 0, count: 16)
  var count: UInt32 = 0
  guard CGGetActiveDisplayList(16, &ids, &count) == .success else { return [] }
  return ids.prefix(Int(count)).filter { CGDisplayIsAsleep($0) == 0 }.map { CGDisplayBounds($0) }
}

struct Result { var visible: Double; var windows: Int; var locked: Bool; var bounds: CGRect = .zero }

func measure() -> Result {
  if screenLocked() { return Result(visible: 0, windows: 0, locked: true) }
  guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    as? [[String: Any]] else { return Result(visible: 1, windows: -1, locked: false) }
  let displays = awakeDisplays()
  var above: [CGRect] = []
  var best = 0.0
  var windows = 0
  var bounds = CGRect.zero
  for w in list {  // front to back
    let owner = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0
    let layer = (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
    let alpha = (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
    guard let b = w[kCGWindowBounds as String] as? NSDictionary,
          let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { continue }
    if owner == pid && layer == 0 && r.width >= 100 && r.height >= 100 {
      windows += 1
      let n = 16
      var seen = 0
      for i in 0..<n {
        for j in 0..<n {
          let p = CGPoint(x: r.minX + (Double(i) + 0.5) * r.width / Double(n),
                          y: r.minY + (Double(j) + 0.5) * r.height / Double(n))
          if displays.contains(where: { $0.contains(p) }) && !above.contains(where: { $0.contains(p) }) { seen += 1 }
        }
      }
      let f = Double(seen) / Double(n * n)
      if f >= best { best = f; bounds = r }
    }
    if alpha > 0.05 && covers(layer: layer) { above.append(r) }
  }
  return Result(visible: best, windows: windows, locked: false, bounds: bounds)
}

// At least 1% of a window visible counts as visible.
func isVisible(_ r: Result) -> Bool { r.visible >= 0.01 }

if once {
  let r = measure()
  print("{\"visible\":\(isVisible(r)),\"fraction\":\(String(format: "%.3f", r.visible)),\"windows\":\(r.windows),\"locked\":\(r.locked),\"bounds\":[\(Int(r.bounds.minX)),\(Int(r.bounds.minY)),\(Int(r.bounds.width)),\(Int(r.bounds.height))]}")
  exit(0)
}

setvbuf(stdout, nil, _IOLBF, 0)
var last: Bool? = nil
while true {
  if getppid() == 1 { exit(0) }  // the player is gone
  let v = isVisible(measure())
  if v != last { print(v ? "1" : "0"); last = v }
  usleep(useconds_t(interval * 1000))
}
