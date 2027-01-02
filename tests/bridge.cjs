// Isolated Tauri test bridge. No access to real Windows sessions or devices.
module.exports = async (page, options = {}) => {
  const fixture = { current: require("../tauri.conf.json").version, options };
  await page.addInitScript(({ current, options }) => {
    const devices = {
      default_output: "Studio Headphones",
      default_input: "In · USB Microphone",
      system_default: "game",
      outputs: ["Studio Headphones", "Speakers", "Auxiliary DAC"],
      output_kinds: {
        "Studio Headphones": "headphones",
        Speakers: "speaker",
        "Auxiliary DAC": "audio",
      },
      inputs: ["In · USB Microphone", "In · Webcam"],
      labels: {
        "In · Webcam": "Webcam",
        "In · USB Microphone": "USB Microphone",
        game: "Fadewire Game",
        chat: "Fadewire Chat",
      },
      sockets: { 1: "game", 2: "chat", 5: "In · mic", 6: "In · stream" },
    };
    window.devicesFixture = devices;
    window.sessions = ["Discord", "Music", "Browser", "Game"].map((n, i) => ({
      name: n + ".exe",
      pid: 23 + i,
      endpoint: "game",
      app_id: n.toLowerCase(),
      active: true,
    }));
    window.sessions.push({
      name: "Spotify.exe",
      app_id: "spotify",
      pid: 79,
      endpoint: "Speakers",
      active: true,
    });
    if (options.remember) {
      const { pid, game } = options.remember;
      window.sessions = [
        {
          pid,
          app_id: "exe-test",
          name: "Player.exe",
          endpoint: "Speakers",
          active: true,
          has_signal: true,
        },
      ];
      devices.sockets[1] = game;
    }
    window.handlers = {};
    window.captionLog = [];
    window.maximized = false;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd, args) => {
        if (cmd === "plugin:snap-layout|update_snap_bounds") {
          window.overlayRect = args;
          return;
        }
        if (cmd.startsWith("plugin:event|")) return 1;
        return window.captionLog.push(cmd);
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: () => {},
    };
    const desktop = {
      isMaximized: async () => window.maximized,
      onResized: async (fn) => {
        window.resizeCaption = fn;
      },
      minimize: async () => window.captionLog.push("minimize"),
      close: async () => window.captionLog.push("close"),
      toggleMaximize: async () => {
        window.maximized = !window.maximized;
        window.captionLog.push("toggle");
      },
    };
    window.__TAURI__ = {
      window: { getCurrentWindow: () => desktop },
      core: {
        invoke: async (key, args) => {
          if (options.overlay) {
            if (key === "overlay_target") return window.fullscreenGame || null;
            if (key === "watch_overlay") {
              window.watching = args.enabled;
              return window.mockNativeWatch ?? false;
            }
            if (key === "overlay_properties") {
              window.propertyId = args.id;
              return;
            }
            if (key === "overlay_window") {
              window.panel = args.panel;
              return;
            }
            if (key === "listen_stream") {
              window.listenEnabled = args.enabled;
              return;
            }
          }
          if (key === "ribbon_icon") {
            window.ribbonPixels = args;
            window.ribbonUrl = document.querySelector("#win-menu img").src;
            return;
          }
          if (key === "tray_language") window.englishTray = args.english;
          if (key === "interface_zoom") window.appliedZoom = args.percent;
          if (key === "update_policy") {
            const changed = window.updaterPolicy?.previews !== args.previews;
            window.updaterPolicy = args;
            if (changed)
              window.releaseStatus = {
                current,
                ready: false,
                version: null,
              };
            return structuredClone(window.releaseStatus);
          }
          if (key === "check_update") {
            if (window.badManifest)
              throw Error("Подпись обновления недействительна");
            window.releaseStatus.version = window.updaterPolicy.previews
              ? "1.0.0-alpha.99"
              : null;
            return structuredClone(window.releaseStatus);
          }
          if (key === "download_update") {
            window.downloads = (window.downloads || 0) + 1;
            window.releaseStatus.ready = true;
            return structuredClone(window.releaseStatus);
          }
          if (key === "install_update") {
            window.restarted = true;
            return;
          }
          if (key === "launch_mode")
            return sessionStorage.getItem("login") || "off";
          if (key === "startup_mode") {
            if (args.mode) {
              if (window.startupDenied) throw Error("registry unavailable");
              sessionStorage.setItem("startup", args.mode);
            }
            return sessionStorage.getItem("startup") || "off";
          }
          if (key === "hide_window" || key === "show_window")
            window.captionLog.push(key);
          if (key === "system_menu")
            window.captionLog.push(args.atCursor ? "cursor-menu" : "menu");
          if (key === "connect_channels") {
            window.connections = (window.connections || 0) + 1;
            if (
              sessionStorage.getItem("audioFailure") === "persistent" ||
              (sessionStorage.getItem("audioFailure") === "once" &&
                window.connections === 1)
            )
              throw Error("USB/IP unavailable");
            window.slots = args.slots;
            window.connectedFormats = structuredClone(args.formats);
            window.repair = args.repair;
            if (window.rejectStream && args.slots.includes(6))
              throw Error("No stream port");
            if (window.unavailable) throw Error("USB/IP unavailable");
            if (
              window.rejectFormat &&
              args.formats.some((f) => f.encoding === window.rejectFormat)
            )
              throw Error("Format not available");
            devices.formats = Object.fromEntries(
              args.slots.map((slot, i) => [slot, args.formats[i]]),
            );
            for (const id of args.slots) devices.sockets[id] ??= "mix" + id;
            if (sessionStorage.getItem("test24") === "wide") {
              devices.playback_checks = { 1: true };
            }
            if (!window.booted) {
              window.booted = true;
              await new Promise((r) => setTimeout(r, 260));
            }
            return structuredClone(devices);
          }
          if (key === "stop") window.stops = (window.stops || 0) + 1;
          if (key === "pad") {
            window.padBytes = Math.max(0, args.byteLength - 8);
            window.padId = args.length
              ? new DataView(args.buffer, args.byteOffset).getUint32(0, true)
              : 0;
            window.padMask = args[4] || 0;
            (window.padCalls ??= []).push(window.padMask);
            window.padPlaying = !!window.padBytes;
          }
          if (key === "pad_control") window.padControl = args;
          if (key === "retune_channel") {
            window.retunes = (window.retunes || 0) + 1;
            if (window.delayFormat)
              await new Promise((resolve) => (window.finishFormat = resolve));
            const restored = args.format.encoding === window.rejectFormat;
            if (!restored) devices.formats[args.slot] = args.format;
            if (
              !restored &&
              [5, 6].includes(args.slot) &&
              window.wideCapture &&
              args.format.encoding === "pcm24"
            ) {
              devices.formats[args.slot] = {
                ...args.format,
                encoding: "pcm24in32",
              };
            }
            if (window.replaceEndpoint) {
              const old = devices.sockets[args.slot];
              devices.sockets[args.slot] = window.replaceEndpoint;
              window.replaceEndpoint = null;
              for (const s of window.sessions)
                if (s.endpoint === old) s.endpoint = "Speakers";
            }
            if (
              sessionStorage.getItem("test24") === "wide" &&
              args.slot === 1 &&
              args.format.encoding === "pcm24"
            ) {
              devices.formats[1] = {
                encoding: "pcm24in32",
                rate: args.format.rate,
              };
              devices.playback_checks = { 1: true };
              window.confirmation = "playback";
            }
            return {
              devices: structuredClone(devices),
              restored,
              failure: restored
                ? window.formatError || "fw.err_releaseTimeout"
                : null,
              confirmation: restored
                ? "restored"
                : window.confirmation || "windows",
            };
          }
          if (key === "route_app") {
            if (window.failRoute) throw Error("route refused");
            if (args.legacy && !args.legacy.includes(window.preference))
              throw Error("changed externally");
            const targets = window.sessions.filter(
              (s) => s.app_id === args.appId && s.name === args.name,
            );
            if (!targets.length) throw Error("fw.err_refresh");
            window.route = { ...args, pid: targets[0].pid };
            window.routeCalls = (window.routeCalls || 0) + 1;
            window.undoTargets = targets.map((s) => [s, s.endpoint]);
            if (window.delayRoute) {
              window.delayRoute = false;
              await new Promise((resolve) => (window.releaseRoute = resolve));
            }
            const pids = [...new Set(targets.map((s) => s.pid))];
            if (!window.ignoreRoute)
              for (const s of targets) s.endpoint = args.device;
            const system_default = devices.system_default === args.device;
            window.preference = args.device;
            return { pids, undo: 29, system_default };
          }
          if (key === "undo_route") {
            window.undoTicket = args.ticket;
            for (const [s, endpoint] of window.undoTargets)
              s.endpoint = endpoint;
          }
          if (key === "volume_settings") window.volumeSettings = true;
          if (key === "midi_ports") return ["Desk"];
          if (key === "obs_url") return "http://127.0.0.1:49731/test.wav";
          if (key === "start") {
            if (window.failNextStart) {
              window.failNextStart = false;
              throw Error("Unavailable device");
            }
            window.starts = (window.starts || 0) + 1;
            window.started = structuredClone(args);
            window.applied = structuredClone(args.mix);
            const r = args.routes;
            const playback = r.channels.slice(0, -1);
            return {
              targets: r.channels.map((c) => [...c.targets]),
              slots: Object.fromEntries(
                playback
                  .filter((c) => devices.sockets[c.slot])
                  .map((c) => [c.slot, devices.sockets[c.slot]]),
              ),
              stream: r.stream,
            };
          }
          if (key === "apps" && window.activeApp)
            return [{ name: window.activeApp, active: true }];
          if (key === "devices") {
            await new Promise((r) => setTimeout(r, 140));
            return structuredClone(devices);
          }
          if (key === "set_app_volume") {
            (window.volumeWrites ??= []).push(args);
            if (window.rejectVolume) throw "fw.err_appVolume";
            for (const a of window.sessions)
              if (a.app_id === args.appId && a.endpoint === args.endpoint) {
                a.volume = args.volume ?? a.volume ?? 100;
                a.muted = args.muted ?? a.muted ?? false;
                a.silenced = a.muted || a.volume === 0;
              }
          }
          if (key === "apps")
            return structuredClone(
              window.sessions.map((a) => ({
                volume: 100,
                muted: false,
                ...a,
              })),
            );
          if (key === "shortcuts") {
            if (args.keys.includes("Ctrl+F10")) throw Error("Занято Windows");
            window.registered = structuredClone(args.keys);
          }
          if (key === "levels") {
            window.levelCalls = (window.levelCalls || 0) + 1;
            if (window.delayLevels) {
              window.delayLevels = false;
              await new Promise((r) => (window.finishLevels = r));
            }
            for (const [bus, index, slot, level] of args.changes) {
              if (window.started.routes.channels[index].slot !== slot)
                throw Error("stale channel");
              window.applied.buses[bus].levels[index] = level;
            }
            window.lastLevels = args.changes;
          }
          if (key === "apply") {
            window.applied = structuredClone(args.mix);
            window.processing = structuredClone(args.processing);
          }
          if (key === "diagnostics")
            return {
              running,
              failed: false,
              exact_input: !!window.exactAudio,
              exact_outputs: window.exactAudio ? 1 : 0,
              drops: 4,
              usb: window.flows || {},
              cpu_ms: Math.round(performance.now() / 17),
              memory_bytes: 42 * 1048576,
              mic_rate: 48000,
              elapsed_ms: 75000,
              mic_timing: {
                blocks: 7500,
                peak_us: 510,
                peak_gap_us: 29000,
                late: 1,
                over_budget: 0,
              },
              outputs: running
                ? [
                    {
                      name: window.started.routes.monitor,
                      bus: 0,
                      rate: 48000,
                      channels: 2,
                      max_us: 97,
                      blocks: 123,
                      queues: [
                        {
                          index: 0,
                          signal: window.gameMonitor !== false,
                          frames: 960,
                          drops: 3,
                          peak_frames: 1620,
                          extra_frames: 0,
                          reading: true,
                          shortages: 2,
                          restarts: 1,
                        },
                      ],
                    },
                    {
                      name: "",
                      bus: 2,
                      rate: 48000,
                      channels: 2,
                      max_us: 87,
                      blocks: 123,
                      queues: [
                        {
                          index: window.started.routes.channels.length - 1,
                          signal: true,
                          frames: 1440,
                          shortages: 0,
                          restarts: 0,
                          drops: 1,
                          peak_frames: 1960,
                          extra_frames: 480,
                          reading: true,
                        },
                      ],
                    },
                    ...(window.gameToStream
                      ? [
                          {
                            bus: 1,
                            name: "virtual",
                            rate: 48000,
                            blocks: 22,
                            max_us: 42,
                            queues: [
                              {
                                index: 0,
                                signal: true,
                                shortages: 0,
                                restarts: 0,
                                frames: 480,
                              },
                            ],
                          },
                        ]
                      : []),
                  ]
                : [],
            };
          if (key === "status")
            return {
              // Static audio fixture only; production values come from Rust.
              master_peaks: args.meters
                ? [
                    [0.38, 0.31],
                    [0.18, 0.12],
                  ]
                : [
                    [0, 0],
                    [0, 0],
                  ],
              spectrum:
                args.meters && args.spectrumSlot
                  ? {
                      slot: args.spectrumSlot,
                      bins: Array.from(
                        { length: 44 },
                        (_, i) =>
                          0.12 +
                          0.09 * Math.sin(i * 0.65) ** 2 +
                          0.47 *
                            Math.exp(
                              -((i - 12 - args.spectrumSlot * 2) ** 2) / 48,
                            ) +
                          0.22 * Math.exp(-((i - 29) ** 2) / 72),
                      ),
                    }
                  : null,
              pad_id: window.padId || 0,
              playing: !!window.padPlaying,
              pad_progress: window.padPlaying ? 0.35 : 1,
              peaks: [
                [
                  0.56, 0.43, 0.21, 0.23, 0.13, 0.09, 0.04, 0.05, 0, 0, 0.7,
                  0.62,
                ],
                Array(12).fill(0.12),
              ],
              drops: 0,
              failed: !!window.audioError,
            };
        },
      },
      event: {
        emitTo: options.directMini
          ? (...args) => window.deliverMini(...args)
          : undefined,
        listen: async (name, fn) => {
          window.handlers[name] = fn;
        },
      },
    };
  }, fixture);
};
