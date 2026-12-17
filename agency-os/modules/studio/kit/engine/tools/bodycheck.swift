// bodycheck original.jpg cut.png [sheet.png]   compare a cut-out with the photograph it came from
// bodycheck picture.jpg                        measure one picture (AI pictures, finished frames)
// Prints JSON. FAIL = a body part went missing. LOOK = a person or agent must open the sheet at that spot.
import AppKit
import Vision
typealias P = CGPoint
struct Img { let w: Int, h: Int, d: [UInt8], cg: CGImage
  func at(_ x: Int, _ y: Int) -> (Double, Double, Double, Double) { let i = (min(max(y,0),h-1)*w + min(max(x,0),w-1))*4; return (Double(d[i]),Double(d[i+1]),Double(d[i+2]),Double(d[i+3])) }
}
func load(_ p: String, ground: Bool = false) -> Img {
  guard let s = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil), let c = CGImageSourceCreateImageAtIndex(s, 0, nil) else { print("{\"error\":\"cannot read \(p)\"}"); exit(2) }
  let w = 1200, h = Int((Double(c.height)*1200/Double(c.width)).rounded())
  let x = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w*4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  x.interpolationQuality = .high
  if ground { x.setFillColor(CGColor(srgbRed: 0.54, green: 0.87, blue: 0.98, alpha: 1)); x.fill(CGRect(x: 0, y: 0, width: w, height: h)) }
  x.draw(c, in: CGRect(x: 0, y: 0, width: w, height: h))
  return Img(w: w, h: h, d: Array(UnsafeBufferPointer(start: x.data!.assumingMemoryBound(to: UInt8.self), count: w*h*4)), cg: x.makeImage()!)
}
let dist = { (a: P, b: P) -> Double in hypot(Double(a.x-b.x), Double(a.y-b.y)) }
struct Face { var box: CGRect, eyes: P?, chin: P?, roll: Double, pitch: Double, yaw: Double }
struct Body { var faces: [Face] = [], joints: [String: P] = [:], hands: [[String: P]] = [] }
func see(_ m: Img) -> Body {
  var b = Body(); let W = Double(m.w), H = Double(m.h)
  let f = VNDetectFaceLandmarksRequest(), j = VNDetectHumanBodyPoseRequest(), n = VNDetectHumanHandPoseRequest(); n.maximumHandCount = 4
  try? VNImageRequestHandler(cgImage: m.cg).perform([f, j, n])
  for o in f.results ?? [] where o.confidence > 0.5 {
    let r = CGRect(x: o.boundingBox.minX*W, y: (1-o.boundingBox.maxY)*H, width: o.boundingBox.width*W, height: o.boundingBox.height*H)
    func mid(_ g: VNFaceLandmarkRegion2D?) -> P? { guard let q = g?.pointsInImage(imageSize: CGSize(width: W, height: H)), !q.isEmpty else { return nil }; return P(x: q.map{$0.x}.reduce(0,+)/Double(q.count), y: H-q.map{$0.y}.reduce(0,+)/Double(q.count)) }
    let l = mid(o.landmarks?.leftEye), t = mid(o.landmarks?.rightEye)
    let eyes = l != nil && t != nil ? P(x: (l!.x+t!.x)/2, y: (l!.y+t!.y)/2) : nil
    var chin: P?; if let c = o.landmarks?.faceContour?.pointsInImage(imageSize: CGSize(width: W, height: H)), c.count > 2 { let q = c[c.count/2]; chin = P(x: q.x, y: H-q.y) }
    b.faces.append(Face(box: r, eyes: eyes, chin: chin, roll: o.roll?.doubleValue ?? 0, pitch: o.pitch?.doubleValue ?? 0, yaw: o.yaw?.doubleValue ?? 0))
  }
  if let o = j.results?.max(by: { $0.confidence < $1.confidence }), let q = try? o.recognizedPoints(.all) { for (k, v) in q where v.confidence > 0.4 { b.joints[k.rawValue.rawValue] = P(x: v.x*W, y: (1-v.y)*H) } }
  for o in n.results ?? [] where o.confidence > 0.6 { if let q = try? o.recognizedPoints(.all) { var d: [String: P] = [:]; for (k, v) in q where v.confidence > 0.45 { d[k.rawValue.rawValue] = P(x: v.x*W, y: (1-v.y)*H) }; if d.count >= 8 { b.hands.append(d) } } }
  return b
}
var fail: [[String: Any]] = [], look: [[String: Any]] = [], info: [String: Any] = [:]
func add(_ l: inout [[String: Any]], _ s: String, _ p: P) { l.append(["what": s, "at": [Int(p.x), Int(p.y)]]) }

let a = CommandLine.arguments
guard a.count > 1 else { print("bodycheck original.jpg cut.png [sheet.png] | bodycheck picture.jpg"); exit(2) }
let org = load(a[1]), o = see(org)
info["faces"] = o.faces.count; info["hands"] = o.hands.count

// Proportions. Adults, seen roughly from the front; a limb pointing at the camera looks short, so these only ask for a look.
func proportions(_ b: Body, _ add1: (String, P) -> Void) {
  let j = b.joints
  for s in ["left", "right"] {
    if let x = j["\(s)_shoulder_1_joint"], let y = j["\(s)_forearm_joint"], let z = j["\(s)_hand_joint"] { let r = dist(y, z)/max(dist(x, y), 1); info["\(s)ForearmToUpperArm"] = (r*100).rounded()/100; if r < 0.55 || r > 1.6 { add1("\(s) forearm is \(String(format: "%.2f", r)) of the upper arm, about 0.8 to 1 is normal", y) } }
  }
  if let f = b.faces.max(by: { $0.box.width < $1.box.width }) {
    let face = Double(f.box.height)   // brow to chin box, about 0.75 of the head
    if abs(f.yaw) < 0.5, let l = j["left_shoulder_1_joint"], let r = j["right_shoulder_1_joint"] { let v = dist(l, r)/(face/0.75); info["shouldersInHeads"] = (v*100).rounded()/100; if v < 1 || v > 2.6 { add1("shoulders are \(String(format: "%.2f", v)) heads wide, 1.3 to 2.2 is normal", l) } }
    for h in b.hands { if let w = h["VNHLKWRI"], let t = h["VNHLKMTIP"] { let v = dist(w, t)/(face/0.75); if v > 1.15 { add1("a hand is \(String(format: "%.2f", v)) heads long, 0.7 to 0.85 is normal", t) } } }
  }
  for h in b.hands { let tips = ["VNHLKTTIP","VNHLKITIP","VNHLKMTIP","VNHLKRTIP","VNHLKPTIP"].filter { h[$0] != nil }.count; if ProcessInfo.processInfo.environment["BODY_POINTS"] != nil { info["handPoints"] = (info["handPoints"] as? [[String: [Int]]] ?? []) + [h.mapValues { [Int($0.x), Int($0.y)] }] }; info["fingertipsSeen"] = (info["fingertipsSeen"] as? [Int] ?? []) + [tips] }
}

if a.count == 2 { proportions(o) { add(&look, $0, $1) } } else {
  let cut = load(a[2]), shown = load(a[2], ground: true), c = see(shown), W = cut.w, H = cut.h
  if org.h != H { add(&fail, "the cut-out and the photograph do not have the same shape", P(x: 0, y: 0)) }
  func on(_ x: Int, _ y: Int) -> Bool { x >= 0 && y >= 0 && x < W && y < H && cut.d[(y*W+x)*4+3] > 127 }
  func near(_ p: P, _ r: Int) -> Bool { for y in stride(from: -r, through: r, by: 3) { for x in stride(from: -r, through: r, by: 3) where x*x+y*y <= r*r { if on(Int(p.x)+x, Int(p.y)+y) { return true } } }; return false }
  let inside = { (p: P) -> Bool in p.x > 4 && p.y > 4 && Int(p.x) < W-4 && Int(p.y) < H-4 }
  // 1. every joint of a hand we kept must still be there
  for h in o.hands { let k = h.values.filter { near($0, 8) }.count; if Double(k) >= Double(h.count)*0.5 { let x = h.values.map{Double($0.x)}, y = h.values.map{Double($0.y)}, size = max(x.max()!-x.min()!, y.max()!-y.min()!)
    for (n, p) in h where inside(p) && !near(p, 8) { if near(p, Int(size*0.05)) { add(&look, "a fingertip or joint sits on the cut edge (\(n))", p) } else { add(&fail, "part of a kept hand is gone (\(n))", p) } } } }
  // 2. arms: a joint between two kept joints must be kept
  for s in ["left", "right"] { let n = ["\(s)_shoulder_1_joint", "\(s)_forearm_joint", "\(s)_hand_joint"].map { o.joints[$0] }; if let x = n[0], let y = n[1], let z = n[2] { if near(x, 12) && near(z, 12) { for t in stride(from: 0.1, through: 0.9, by: 0.1) { for (u, v) in [(x, y), (y, z)] { let p = P(x: u.x+(v.x-u.x)*t, y: u.y+(v.y-u.y)*t); if inside(p) && !near(p, 14) { add(&fail, "the \(s) arm is broken", p) } } } } } }
  // 3. the head
  for f in o.faces where near(P(x: f.box.midX, y: f.box.midY), 6) {
    let C = P(x: f.box.midX, y: f.box.midY), R = Double(f.box.height), up = -Double.pi/2
    if inside(C) && !c.faces.contains(where: { dist(P(x: $0.box.midX, y: $0.box.midY), C) < R*0.5 }) { add(&look, "the face is no longer recognised after the cut", C) }
    // walk outward from the face centre to the last kept pixel, across the top of the head
    var rad: [Double] = [], ang: [Double] = []
    for k in -100...100 { let t = up + Double(k)*Double.pi/200*1.05; var last = 0.0, gap = 0.0, r = 0.0
      while r < R*1.9 { if on(Int(C.x+cos(t)*r), Int(C.y+sin(t)*r)) { last = r; gap = 0 } else { gap += 1; if gap > R*0.05 { break } }; r += 1 }
      rad.append(last); ang.append(t) }
    // a lump or dent: the outline leaves the median of its neighbours (about 9 degrees each side)
    var worst = 0.0, wi = 0
    for i in 35..<(rad.count-35) { let m = rad[(i-10)...(i+10)].sorted()[10], v = (rad[i]-m)/R; if abs(v) > abs(worst) { worst = v; wi = i } }
    let wp = P(x: C.x+cos(ang[wi])*rad[wi], y: C.y+sin(ang[wi])*rad[wi])
    info["headOutlineWorst"] = (worst*1000).rounded()/1000
    if abs(worst) > 0.045 && abs(worst) < 0.2 && rad[wi] < R*1.85 && inside(wp) { add(&look, worst > 0 ? "a piece sticks out of the head outline (\(Int(worst*100))% of the face height)" : "a dent in the head outline (\(Int(-worst*100))% of the face height)", wp) }
    // a lock of hair cut off halfway: a thin piece on the outline, and the photograph goes on past its tip
    let z = CGRect(x: C.x-R*1.5, y: C.y-R*1.8, width: R*3, height: R*2.1).intersection(CGRect(x: 0, y: 0, width: W, height: H)), zx = Int(z.minX), zy = Int(z.minY), zw = Int(z.width), zh = Int(z.height), rr = max(R*0.035, 6)
    func far(_ src: (Int, Int) -> Bool) -> [Double] { // distance to the nearest true cell, two-pass
      var d = [Double](repeating: 1e6, count: zw*zh); for y in 0..<zh { for x in 0..<zw where src(x, y) { d[y*zw+x] = 0 } }
      for y in 0..<zh { for x in 0..<zw { var v = d[y*zw+x]; if x>0 { v = min(v, d[y*zw+x-1]+1) }; if y>0 { v = min(v, d[(y-1)*zw+x]+1); if x>0 { v = min(v, d[(y-1)*zw+x-1]+1.414) }; if x<zw-1 { v = min(v, d[(y-1)*zw+x+1]+1.414) } }; d[y*zw+x] = v } }
      for y in (0..<zh).reversed() { for x in (0..<zw).reversed() { var v = d[y*zw+x]; if x<zw-1 { v = min(v, d[y*zw+x+1]+1) }; if y<zh-1 { v = min(v, d[(y+1)*zw+x]+1); if x>0 { v = min(v, d[(y+1)*zw+x-1]+1.414) }; if x<zw-1 { v = min(v, d[(y+1)*zw+x+1]+1.414) } }; d[y*zw+x] = v } }
      return d }
    let keep = (0..<zw*zh).map { on(zx+$0%zw, zy+$0/zw) }
    let depth = far { x, y in !keep[y*zw+x] }, back = far { x, y in depth[y*zw+x] > rr }
    var seen = [Bool](repeating: false, count: zw*zh), stubs = 0
    for s0 in 0..<zw*zh where keep[s0] && back[s0] > rr+1.5 && !seen[s0] {
      var q = [s0], n = 0, tip = s0; seen[s0] = true
      while let u = q.popLast() { n += 1; if back[u] > back[tip] { tip = u }; let ux = u%zw, uy = u/zw; for (dx, dy) in [(1,0),(-1,0),(0,1),(0,-1)] { let x = ux+dx, y = uy+dy; if x >= 0 && y >= 0 && x < zw && y < zh { let v = y*zw+x; if keep[v] && back[v] > rr+1.5 && !seen[v] { seen[v] = true; q.append(v) } } } }
      let tx = zx+tip%zw, ty = zy+tip/zw, e = P(x: tx, y: ty); if n < 12 || back[tip]-rr < R*0.018 || !inside(e) { continue }
      var bg: [(Double, Double, Double)] = []; for y in stride(from: ty-45, through: ty+45, by: 3) { for x in stride(from: tx-45, through: tx+45, by: 3) where x >= 0 && y >= 0 && x < W && y < H && cut.d[(y*W+x)*4+3] < 8 { let v = org.at(x, y); bg.append((v.0, v.1, v.2)) } }
      if bg.count < 30 { continue }
      let m = (bg.map{$0.0}.sorted()[bg.count/2], bg.map{$0.1}.sorted()[bg.count/2], bg.map{$0.2}.sorted()[bg.count/2]); var rest = 0
      for y in ty-14...ty+14 { for x in tx-14...tx+14 where x >= 0 && y >= 0 && x < W && y < H && cut.d[(y*W+x)*4+3] < 90 { let v = org.at(x, y); if abs(v.0-m.0)+abs(v.1-m.1)+abs(v.2-m.2) > 60 { rest += 1 } } }
      if rest > 14 { stubs += 1; if stubs <= 4 { add(&look, "a lock of hair or an edge is cut off halfway", e) } } }
    info["cutShort"] = stubs
    // a glow of the old background: the edge fades over too many pixels
    var soft = 0, line = 0
    for y in zy..<min(zy+zh, Int(C.y)) { for x in zx..<zx+zw { let v = cut.d[(y*W+x)*4+3]; if v > 25 && v < 230 { soft += 1 }; if v > 127 && (!on(x+1, y) || !on(x-1, y) || !on(x, y+1) || !on(x, y-1)) { line += 1 } } }
    let fade = Double(soft)/Double(max(line, 1)); info["edgeFade"] = (fade*10).rounded()/10
    // sliced through: the photograph goes on with the same colour just outside the cut
    var run = 0, best = 0, bi = 0
    for i in 0..<rad.count { let t = ang[i], r = rad[i]
      func tone(_ d: Double) -> (Double, Double, Double) { var s = (0.0, 0.0, 0.0); for q in -2...2 { let v = org.at(Int(C.x+cos(t)*(r+d)-sin(t)*Double(q)), Int(C.y+sin(t)*(r+d)+cos(t)*Double(q))); s.0 += v.0/5; s.1 += v.1/5; s.2 += v.2/5 }; return s }
      let x = tone(-7), y = tone(7), e = P(x: C.x+cos(t)*r, y: C.y+sin(t)*r), dark = max(x.0+x.1+x.2, y.0+y.1+y.2)/3 < 30
      let d = sqrt(pow(x.0-y.0, 2)+pow(x.1-y.1, 2)+pow(x.2-y.2, 2))
      if d < 14 && !dark && inside(e) && r < R*1.85 { run += 1; if run > best { best = run; bi = i - run/2 } } else { run = 0 } }
    info["slicedDegrees"] = Int(Double(best)*0.945)
    if best > 8 { add(&look, "the cut runs through the head, not along its edge, for \(Int(Double(best)*0.945)) degrees", P(x: C.x+cos(ang[bi])*rad[bi], y: C.y+sin(ang[bi])*rad[bi])) }
    // skull: eyes sit about halfway between crown and chin
    if let e = f.eyes, let q = f.chin, abs(f.pitch) < 0.4 { let l = max(dist(e, q), 1), ux = (e.x-q.x)/l, uy = (e.y-q.y)/l; var t = 0.0, last = 0.0; while t < l*3 { if on(Int(e.x+ux*t), Int(e.y+uy*t)) { last = t }; t += 1 }
      let s = last/(last+l); info["skullShare"] = (s*100).rounded()/100; let crown = P(x: e.x+ux*last, y: e.y+uy*last); if s < 0.37 && inside(crown) { add(&look, "only \(Int(s*100))% of the head is above the eyes, about half is normal: is the skull cut off?", crown) } }
  }
  proportions(c) { add(&look, $0, $1) }
  // sheet: photograph beside cut-out, for the head and for each hand
  if a.count > 3 {
    var zones: [CGRect] = o.faces.map { $0.box.insetBy(dx: -$0.box.width*0.7, dy: -$0.box.height*0.8).offsetBy(dx: 0, dy: -$0.box.height*0.2) }
    for h in o.hands where Double(h.values.filter { near($0, 8) }.count) >= Double(h.count)*0.5 { let x = h.values.map{$0.x}, y = h.values.map{$0.y}; let r = CGRect(x: x.min()!, y: y.min()!, width: x.max()!-x.min()!, height: y.max()!-y.min()!); zones.append(r.insetBy(dx: -r.width*0.3-20, dy: -r.height*0.3-20)) }
    if zones.isEmpty { zones = [CGRect(x: 0, y: 0, width: W, height: H)] }
    let S = 620, rows = zones.count, x = CGContext(data: nil, width: S*2+10, height: (S+10)*rows, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    x.setFillColor(.white); x.fill(CGRect(x: 0, y: 0, width: S*2+10, height: (S+10)*rows)); x.interpolationQuality = .high
    for (i, z) in zones.enumerated() { let side = max(z.width, z.height), q = CGRect(x: z.midX-side/2, y: z.midY-side/2, width: side, height: side), k = Double(S)/side, by = Double((S+10)*(rows-1-i)+10)
      for (n, m) in [org, shown].enumerated() { x.saveGState(); let ox = Double(n*(S+10)); x.clip(to: CGRect(x: ox, y: by, width: Double(S), height: Double(S))); x.draw(m.cg, in: CGRect(x: ox-q.minX*k, y: by+Double(S)-(Double(H)-q.minY)*k, width: Double(W)*k, height: Double(H)*k))
        if n == 1 { x.setStrokeColor(CGColor(srgbRed: 1, green: 0, blue: 0.2, alpha: 1)); x.setLineWidth(4); for p in (fail+look).compactMap({ $0["at"] as? [Int] }) { x.strokeEllipse(in: CGRect(x: ox+(Double(p[0])-q.minX)*k-26, y: by+Double(S)-(Double(p[1])-q.minY)*k-26, width: 52, height: 52)) } }
        x.restoreGState() } }
    try? NSBitmapImageRep(cgImage: x.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[3]))
  }
}
let r: [String: Any] = ["status": !fail.isEmpty ? "FAIL" : !look.isEmpty ? "LOOK" : "CLEAR", "fail": fail, "look": look, "measured": info]
print(String(data: try! JSONSerialization.data(withJSONObject: r, options: [.sortedKeys, .withoutEscapingSlashes]), encoding: .utf8)!)
exit(fail.isEmpty ? 0 : 1)
