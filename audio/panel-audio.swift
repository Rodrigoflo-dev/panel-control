// panel-audio: ayudante de sonido del panel (solo macOS 14.4+).
// - Lista las salidas de audio y cambia la salida por defecto.
// - Volumen por app con "process taps" de Core Audio: la app se silencia y
//   su sonido se vuelve a reproducir con la ganancia elegida (0 %–200 %).
// Protocolo: una línea JSON por petición en stdin, una por respuesta en stdout.
// No ejecuta nada externo ni acepta rutas: solo claves que él mismo listó.
import AppKit
import AudioToolbox
import CoreAudio
import Darwin
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

// ---------- Re-lanzarse "desatendido" ----------
// Así macOS pide el permiso de audio para este programa y no para node.
@_silgen_name("responsibility_spawnattrs_setdisclaim")
func c_setDisclaim(_ attrs: UnsafeMutablePointer<posix_spawnattr_t?>, _ disclaim: Int32) -> Int32
@_silgen_name("responsibility_get_pid_responsible_for_pid")
func c_responsiblePid(_ pid: pid_t) -> pid_t
@_silgen_name("proc_pidpath")
func c_pidPath(_ pid: Int32, _ buf: UnsafeMutableRawPointer, _ size: UInt32) -> Int32

if !CommandLine.arguments.contains("--child") {
  let path = Bundle.main.executablePath ?? CommandLine.arguments[0]
  var attr: posix_spawnattr_t? = nil
  posix_spawnattr_init(&attr)
  _ = c_setDisclaim(&attr, 1)
  var pid: pid_t = 0
  let argv: [UnsafeMutablePointer<CChar>?] = [strdup(path), strdup("--child"), nil]
  if posix_spawn(&pid, path, nil, &attr, argv, environ) == 0 {
    for sig in [SIGTERM, SIGINT, SIGHUP] {
      signal(sig, SIG_IGN)
      let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
      src.setEventHandler { kill(pid, SIGTERM) }
      src.resume()
      _ = Unmanaged.passRetained(src)
    }
    DispatchQueue.global().async {
      var status: Int32 = 0
      waitpid(pid, &status, 0)
      exit((status >> 8) & 0xff)
    }
    dispatchMain()
  }
  // Si no se pudo, seguimos en este mismo proceso.
}

// ---------- Utilidades de Core Audio ----------
func addr(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func getValue<T>(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ initial: T, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> T? {
  var a = addr(sel, scope)
  var v = initial
  var size = UInt32(MemoryLayout<T>.size)
  return AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr ? v : nil
}

func getString(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
  var a = addr(sel)
  var v: Unmanaged<CFString>? = nil
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr, let s = v else { return nil }
  return s.takeRetainedValue() as String
}

func getIDs(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [AudioObjectID] {
  var a = addr(sel, scope)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(obj, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}

let system = AudioObjectID(kAudioObjectSystemObject)

func defaultOutput() -> AudioObjectID {
  getValue(system, kAudioHardwarePropertyDefaultOutputDevice, AudioObjectID(0)) ?? 0
}

// ---------- Salidas ----------
struct Device { let id: AudioObjectID; let uid: String; let name: String; let kind: String }

func kindOf(_ id: AudioObjectID) -> String {
  switch getValue(id, kAudioDevicePropertyTransportType, UInt32(0)) ?? 0 {
  case kAudioDeviceTransportTypeBuiltIn: return "builtin"
  case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
  case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "display"
  case kAudioDeviceTransportTypeUSB: return "usb"
  case kAudioDeviceTransportTypeAirPlay: return "airplay"
  case kAudioDeviceTransportTypeVirtual, kAudioDeviceTransportTypeAggregate: return "virtual"
  default: return "other"
  }
}

func outputDevices() -> [Device] {
  getIDs(system, kAudioHardwarePropertyDevices).compactMap { id in
    guard !getIDs(id, kAudioDevicePropertyStreams, scope: kAudioObjectPropertyScopeOutput).isEmpty,
      let uid = getString(id, kAudioDevicePropertyDeviceUID), !uid.hasPrefix("panel-control-"),
      let name = getString(id, kAudioObjectPropertyName) else { return nil }
    return Device(id: id, uid: uid, name: name, kind: kindOf(id))
  }
}

func setOutput(_ uid: String) -> String? {
  guard let d = outputDevices().first(where: { $0.uid == uid }) else { return "Esa salida ya no está" }
  var a = addr(kAudioHardwarePropertyDefaultOutputDevice)
  var id = d.id
  if AudioObjectSetPropertyData(system, &a, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &id) != noErr { return "macOS no dejó cambiar la salida" }
  var b = addr(kAudioHardwarePropertyDefaultSystemOutputDevice)
  _ = AudioObjectSetPropertyData(system, &b, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &id)
  return nil
}

// ---------- Procesos con audio ----------
struct Proc { let obj: AudioObjectID; let key: String; let name: String; let playing: Bool }

func pathOf(_ pid: pid_t) -> String? {
  var buf = [CChar](repeating: 0, count: 4096)
  let n = buf.withUnsafeMutableBytes { c_pidPath(pid, $0.baseAddress!, 4096) }
  return n > 0 ? String(cString: buf) : nil
}

func appOf(_ path: String) -> String? {
  guard let r = path.range(of: ".app/") else { return path.hasSuffix(".app") ? path : nil }
  return String(path[..<r.lowerBound]) + ".app"
}

let myPid = getpid()
var nameCache: [pid_t: (String, String)] = [:]

func identify(_ pid: pid_t, bundle: String) -> (key: String, name: String) {
  if let c = nameCache[pid] { return c }
  let owner = c_responsiblePid(pid)
  var result: (String, String)
  if let p = pathOf(owner > 0 ? owner : pid) ?? pathOf(pid), let app = appOf(p) {
    let n = FileManager.default.displayName(atPath: app)
    result = ("app:" + app, n.hasSuffix(".app") ? String(n.dropLast(4)) : n)
  } else if let ra = NSRunningApplication(processIdentifier: owner > 0 ? owner : pid), let n = ra.localizedName {
    result = ("bundle:" + (ra.bundleIdentifier ?? bundle), n)
  } else {
    result = ("bundle:" + (bundle.isEmpty ? "pid.\(pid)" : bundle), bundle.isEmpty ? "Proceso \(pid)" : bundle)
  }
  nameCache[pid] = result
  return result
}

func audioProcs() -> [Proc] {
  getIDs(system, kAudioHardwarePropertyProcessObjectList).compactMap { obj in
    guard let pid = getValue(obj, kAudioProcessPropertyPID, pid_t(0)), pid != myPid else { return nil }
    let bundle = getString(obj, kAudioProcessPropertyBundleID) ?? ""
    let playing = (getValue(obj, kAudioProcessPropertyIsRunningOutput, UInt32(0)) ?? 0) != 0
    let id = identify(pid, bundle: bundle)
    return Proc(obj: obj, key: id.key, name: id.name, playing: playing)
  }
}

// ---------- Volumen por app ----------
final class Tap {
  let key: String
  let objects: [AudioObjectID]
  let device: AudioObjectID
  var tapID = AudioObjectID(0)
  var aggID = AudioObjectID(0)
  var procID: AudioDeviceIOProcID?
  let gain = UnsafeMutablePointer<Float>.allocate(capacity: 1)
  /// Pico de la entrada (antes de la ganancia), para el medidor del panel.
  let peak = UnsafeMutablePointer<Float>.allocate(capacity: 1)
  /// Veces que macOS llamó al bloque de audio: si sigue en 0, no hay permiso.
  let calls = UnsafeMutablePointer<Int>.allocate(capacity: 1)
  let startedAt = Date()

  init(key: String, objects: [AudioObjectID], device: AudioObjectID, gain g: Float) {
    self.key = key
    self.objects = objects
    self.device = device
    gain.pointee = g
    peak.pointee = 0
    calls.pointee = 0
  }

  /** Devuelve nil si va bien o el OSStatus que falló. */
  func start(name: String) -> OSStatus? {
    let desc = CATapDescription(stereoMixdownOfProcesses: objects)
    desc.name = "Panel \(name)"
    desc.isPrivate = true
    desc.muteBehavior = .muted
    var st = AudioHardwareCreateProcessTap(desc, &tapID)
    if st != noErr { return st }
    guard let outUID = getString(device, kAudioDevicePropertyDeviceUID) else { return -1 }
    let agg: [String: Any] = [
      kAudioAggregateDeviceNameKey: "Panel \(name)",
      kAudioAggregateDeviceUIDKey: "panel-control-\(UUID().uuidString)",
      kAudioAggregateDeviceMainSubDeviceKey: outUID,
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outUID]],
      kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: desc.uuid.uuidString]],
    ]
    st = AudioHardwareCreateAggregateDevice(agg as CFDictionary, &aggID)
    if st != noErr { return st }
    // Las entradas propias de la salida (p. ej. el micro de unos audífonos USB) van antes que la del tap.
    let skip = getIDs(device, kAudioDevicePropertyStreams, scope: kAudioObjectPropertyScopeInput).count
    let g = gain
    let pk = peak
    let cl = calls
    st = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, nil) { _, inData, _, outData, _ in
      let outs = UnsafeMutableAudioBufferListPointer(outData)
      let ins = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inData))
      var inChannels = 0
      for i in skip..<max(skip, ins.count) { inChannels += Int(ins[i].mNumberChannels) }
      let k = g.pointee
      var top: Float = 0
      var outIndex = 0
      for ob in outs {
        guard let od = ob.mData?.assumingMemoryBound(to: Float.self) else { continue }
        let och = max(1, Int(ob.mNumberChannels))
        let frames = Int(ob.mDataByteSize) / (4 * och)
        for c in 0..<och {
          // Busca el canal de entrada que toca (estéreo → se repite si hay más salidas).
          var src: UnsafeMutablePointer<Float>? = nil
          var ich = 1
          var iframes = 0
          if inChannels > 0 {
            var want = (outIndex + c) % inChannels
            for i in skip..<ins.count {
              let n = Int(ins[i].mNumberChannels)
              if want < n, let d = ins[i].mData?.assumingMemoryBound(to: Float.self) {
                src = d + want
                ich = n
                iframes = Int(ins[i].mDataByteSize) / (4 * max(1, n))
                break
              }
              want -= n
            }
          }
          for f in 0..<frames {
            var v: Float = 0
            if let s = src, f < iframes {
              let x = s[f * ich]
              if abs(x) > top { top = abs(x) }
              v = x * k
            }
            od[f * och + c] = min(1, max(-1, v))
          }
        }
        outIndex += och
      }
      pk.pointee = max(top, pk.pointee * 0.9)
      cl.pointee &+= 1
    }
    if st != noErr { return st }
    st = AudioDeviceStart(aggID, procID)
    return st == noErr ? nil : st
  }

  func stop() {
    if aggID != 0, let p = procID {
      AudioDeviceStop(aggID, p)
      AudioDeviceDestroyIOProcID(aggID, p)
    }
    if aggID != 0 { AudioHardwareDestroyAggregateDevice(aggID) }
    if tapID != 0 { AudioHardwareDestroyProcessTap(tapID) }
    aggID = 0
    tapID = 0
    procID = nil
  }
}

var gains: [String: Float] = [:]
var taps: [String: Tap] = [:]
var lastError: String? = nil
var permissionDenied = false
let denyText = "Falta el permiso de grabación de audio del sistema"

/// Sin permiso macOS silencia la app pero no nos pasa su sonido: deshacerlo.
func checkSilentTaps() {
  for (key, tap) in taps where tap.calls.pointee == 0 && Date().timeIntervalSince(tap.startedAt) > 1.5 {
    tap.stop()
    taps[key] = nil
    permissionDenied = true
    lastError = denyText
  }
}

func sync() {
  let procs = audioProcs()
  let dev = defaultOutput()
  var byKey: [String: [Proc]] = [:]
  for p in procs { byKey[p.key, default: []].append(p) }
  for (key, tap) in taps {
    let g = gains[key] ?? 1
    let objs = (byKey[key] ?? []).map(\.obj).sorted()
    if g == 1 || objs.isEmpty || objs != tap.objects.sorted() || tap.device != dev {
      tap.stop()
      taps[key] = nil
    } else {
      tap.gain.pointee = g
    }
  }
  guard dev != 0, !permissionDenied else { return }
  for (key, g) in gains where g != 1 && taps[key] == nil {
    guard let list = byKey[key], !list.isEmpty else { continue }
    let tap = Tap(key: key, objects: list.map(\.obj), device: dev, gain: g)
    if let st = tap.start(name: list[0].name) {
      tap.stop()
      // 'nope' / kAudioHardwareIllegalOperationError suele ser falta de permiso.
      permissionDenied = st == 1852797029 || st == 560492391
      lastError = permissionDenied ? denyText : "No se pudo ajustar \(list[0].name) (\(st))"
    } else {
      taps[key] = tap
      lastError = nil
      permissionDenied = false
    }
  }
}

func state() -> [String: Any] {
  let def = defaultOutput()
  let devices = outputDevices().map { ["uid": $0.uid, "name": $0.name, "kind": $0.kind, "default": $0.id == def] as [String: Any] }
  var apps: [String: [String: Any]] = [:]
  for p in audioProcs() {
    var e = apps[p.key] ?? ["key": p.key, "name": p.name, "playing": false, "gain": Double(gains[p.key] ?? 1), "active": taps[p.key] != nil, "level": Double(taps[p.key]?.peak.pointee ?? -1)]
    if p.playing { e["playing"] = true }
    apps[p.key] = e
  }
  var out: [String: Any] = ["devices": devices, "apps": Array(apps.values), "permission": !permissionDenied]
  if let e = lastError { out["error"] = e }
  return out
}

func reply(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: data, encoding: .utf8) else { return }
  print(s)
}

func handle(_ line: String) {
  guard let data = line.data(using: .utf8), let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
  let id = req["id"] ?? 0
  var res: [String: Any] = ["id": id, "ok": true]
  switch req["cmd"] as? String {
  case "state":
    break
  case "output":
    if let uid = req["uid"] as? String, let err = setOutput(uid) { res = ["id": id, "ok": false, "error": err] }
    sync()
  case "gain":
    // Solo claves que este programa listó (o que ya tenían volumen guardado).
    if let key = req["key"] as? String, let g = (req["gain"] as? NSNumber)?.floatValue, g >= 0, g <= 2, key.count < 600 {
      gains[key] = (abs(g - 1) < 0.001) ? nil : g
      permissionDenied = false
      sync()
    } else {
      res = ["id": id, "ok": false, "error": "Valor no válido"]
    }
  default:
    res = ["id": id, "ok": false, "error": "Orden desconocida"]
  }
  res.merge(state()) { a, _ in a }
  reply(res)
}

// Lee stdin en otro hilo; todo lo de Core Audio pasa en la cola principal.
DispatchQueue.global().async {
  while let line = readLine() {
    DispatchQueue.main.async { handle(line) }
  }
  DispatchQueue.main.async {
    for t in taps.values { t.stop() }
    exit(0)
  }
}

// Revisa cada 2 s: apps que abren audio nuevo, cambio de salida, padre muerto.
let parent = getppid()
let timer = DispatchSource.makeTimerSource(queue: .main)
timer.schedule(deadline: .now() + 2, repeating: 2)
timer.setEventHandler {
  if getppid() != parent {
    for t in taps.values { t.stop() }
    exit(0)
  }
  checkSilentTaps()
  if !gains.isEmpty || !taps.isEmpty { sync() }
}
timer.resume()
for sig in [SIGTERM, SIGINT] {
  signal(sig, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  src.setEventHandler {
    for t in taps.values { t.stop() }
    exit(0)
  }
  src.resume()
  _ = Unmanaged.passRetained(src)
}
dispatchMain()
