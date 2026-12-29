// Tracing commands (coverage, call hooks).
static std::map<u32, std::function<void(u32)>> hookFns;
static void hookCb(void *, u32 pc) { auto i = hookFns.find(pc & 0xffffff); if (i != hookFns.end()) i->second(pc); }
static void hooksOn() { if (!hookmap) hookmap = (u8 *)calloc(8 << 20, 1); oracle_hooks(hookmap, cov, hookCb); }
static u32 tick; // simulation steps so far (command cross)
static void addHook(u32 a, std::function<void(u32)> f) { hooksOn(); hookFns[a & 0xffffff] = f; hookmap[(a & 0xffffff) >> 1] = 1; }
static std::map<u64, u64> hist;
// is the main game program (and not the movie player or the loader) in memory?
static bool isGame() { static std::string im; if (im.empty()) { std::ifstream f("build/disc/LEMANS24.BIN", std::ios::binary); im.assign(std::istreambuf_iterator<char>(f), {}); } return !memcmp(ram + 0x18854, im.data() + 0x8854, 0x4000); }
static bool traceCommand(const std::string &cmd, std::istringstream &ss) {
	if (cmd == "cov") { // cov start | cov <file>: per-instruction execution counts
		std::string p; ss >> p;
		if (p == "start") { if (!cov) cov = (u32 *)calloc(8 << 20, 4); else memset(cov, 0, 32 << 20); hooksOn(); }
		else { wr(p, cov, 32 << 20); u32 *c = cov; cov = nullptr; hooksOn(); free(c); }
		return true;
	}
	if (cmd == "count") { // count <addr>: count calls, printing at each `counts`
		u32 a; ss >> std::hex >> a; static std::map<u32, u64> n; addHook(a, [=](u32) { n[a]++; }); hookFns[0xffffffff] = [&](u32) { for (auto &k : n) printf("%08x: %llu\n", k.first, (unsigned long long)k.second), k.second = 0; }; return true;
	}
	if (cmd == "counts") { hookFns[0xffffffff](0); return true; }
	if (cmd == "icalls") { // icalls <sitefile> | icalls dump <out>: record targets of indirect calls
		std::string p; ss >> p;
		if (p == "dump") { ss >> p; FILE *f = fopen(p.c_str(), "w"); for (auto &k : hist) fprintf(f, "%08x %08x %llu\n", (u32)(k.first >> 32), (u32)k.first, (unsigned long long)k.second); fclose(f); return true; }
		std::ifstream f(p); std::string l; int n = 0; while (std::getline(f, l)) { u32 a = strtoul(l.c_str(), 0, 16); addHook(a, [=](u32) { int r = (*(u16 *)(ram + (a & 0xffffff)) >> 8) & 15; hist[(u64)a << 32 | cx->r[r]]++; }); n++; } printf("%d sites\n", n); return true;
	}
	if (cmd == "snap" || cmd == "arm") { // snap <addr> <nth> <file> [exitfile]: machine state (240-byte header + RAM) at the nth entry of a function, optionally also when it returns; runs frames until done
		u32 a; int n; std::string p, q; ss >> std::hex >> a >> std::dec >> n >> p; ss >> q; static bool done; done = false; static int k; k = 0; static u32 sp; static bool in; in = false;
		auto dump = [](const std::string &f) { u32 h[60] = {}; memcpy(h, cx->r, 64); memcpy(h + 16, cx->fr, 64); memcpy(h + 32, cx->xf, 64); h[48] = cx->pr; h[49] = cx->fpscr; h[50] = cx->fpul; h[51] = (u32)cx->mac; h[52] = cx->mac >> 32; h[53] = cx->gbr; h[54] = cx->pc; FILE *o = fopen(f.c_str(), "wb"); fwrite(h, 4, 60, o); fwrite(ram, 1, 16 << 20, o); fclose(o); };
		addHook(a, [=](u32) { if (in || done || !isGame() || ++k < n) return; dump(p); printf("snapshot %s\n", p.c_str()); if (q.empty()) { done = true; return; } in = true; sp = cx->r[15]; u32 ret = cx->pr; addHook(ret, [=](u32) { if (!in || cx->r[15] != sp) return; in = false; dump(q); done = true; hookFns.erase(ret & 0xffffff); hookmap[(ret & 0xffffff) >> 1] = 0; }); });
		if (cmd == "arm") return true; // arm: same, but returns at once; the snapshot is taken during later `run`s
		int f = 0; while (!done && f < 2000) { core_run(); f++; } hookFns.erase(a & 0xffffff); hookmap[(a & 0xffffff) >> 1] = 0; printf("snap %s after %d frames\n", done ? "ok" : "FAILED", f); return true;
	}
	if (cmd == "log") { // log <file> <addr>...: r4, r5 and return address of every call of these functions
		std::string p; ss >> p; static FILE *f; f = fopen(p.c_str(), "w"); u32 a; while (ss >> std::hex >> a) addHook(a, [=](u32) { if (isGame()) { fprintf(f, "%08x %x %x %08x %u\n", a, cx->r[4], cx->r[5], cx->pr, tick); fflush(f); } }); return true; }
	if (cmd == "logmem") { // logmem <file> <addr> <offset> <words>: return address and the words at r5 + offset at every call
		std::string p; u32 a, o, n; ss >> p >> std::hex >> a >> o >> n; static FILE *f; f = fopen(p.c_str(), "w"); addHook(a, [=](u32) { if (!isGame()) return; fprintf(f, "%08x", cx->pr); for (u32 i = 0; i < n; i++) fprintf(f, " %08x", R32(cx->r[5] + o + i * 4)); fprintf(f, "\n"); fflush(f); }); return true; }
	if (cmd == "voicelog") { // voicelog <file>: sound voices handed out and given back: step, address, arguments, voices in use before the call, sound-chip samples
		std::string p; ss >> p; static FILE *f; f = fopen(p.c_str(), "w"); for (u32 a : {0x8c177fe0u, 0x8c177e28u, 0x8c177fa0u, 0x8c177f7au, 0x8c177e9cu}) addHook(a, [=](u32) { if (!isGame()) return; u32 m = 0; for (int i = 0; i < 32; i++) if (R32(0x8c2b67ec + i * 4)) m |= 1u << i; fprintf(f, "%u %08x %x %x %x %08x\n", tick, a, cx->r[4], cx->r[5], cx->r[6], m); fflush(f); }); return true; }
	if (cmd == "times") { // times <file> <addr>...: time (processor cycles) of every arrival at these addresses; after the command cross
		std::string p; u32 a; ss >> p; static FILE *f; f = fopen(p.c_str(), "w"); while (ss >> std::hex >> a) { auto old = hookFns.count(a & 0xffffff) ? hookFns[a & 0xffffff] : nullptr; addHook(a, [=](u32 pc) { if (isGame()) fprintf(f, "%llu %u %08x %08x %08x\n", (unsigned long long)oracle_cycles(), tick, a, cx->r[4], cx->pr); if (old) old(pc); }); } return true; }
	if (cmd == "rnglog") { // rnglog <file> <file with addresses>: state of the effects' random numbers at every draw
		std::string p, q; ss >> p >> q; static FILE *f; f = fopen(p.c_str(), "w"); std::ifstream l(q); std::string x; while (std::getline(l, x)) { u32 a = strtoul(x.c_str(), 0, 16); addHook(a, [=](u32) { if (isGame()) { u32 v = R32(0x8c26c238); fprintf(f, "%u %u\n", tick, v ? R32(R32(v)) : 0); fflush(f); } }); } return true; }
	if (cmd == "poison") { // poison <seed> [file with function addresses]: fill memory whose content is undefined for the game (new allocations, unused stack) with random numbers, and shift the timing a little; what then differs between seeds is not determined by the game
		static u32 rng, size, count; std::string fns; ss >> rng >> fns; rng = rng * 2654435761u | 1; static std::set<u32> rets; static auto rnd = [] { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return rng; };
		static auto stack = [] { u32 sp = cx->r[15] & 0xffffff; if (sp > 0xc000 && sp <= 0xf400) for (u32 a = std::max(0xc000u, sp - 0x1000); a < sp; a += 4) *(u32 *)(ram + a) = rnd(); };
		for (u32 x : {0x8c15a0fcu, 0x8c159fc0u}) addHook(x, [=](u32) { if (!isGame()) return; stack(); if (x == 0x8c159fc0) return; size = cx->r[4]; if (++count % 997 == 0) cx->cycles -= rnd() % 200000;
			u32 ret = cx->pr; if (!rets.insert(ret).second) return; addHook(ret, [=](u32) { u32 p = cx->r[0] & 0xffffff; u32 size = -*(s32 *)(ram + p - 4); /* with padding */ if (p && size < (8 << 20)) for (u32 i = 0; i + 4 <= size; i += 4) *(u32 *)(ram + p + i) = rnd(); stack(); }); });
		addHook(0x8c010000, [=](u32) { static bool once; if (once || !isGame()) return; once = true; for (u32 i = 0x2d1ac8; i < 0x1000000; i += 4) *(u32 *)(ram + i) = rnd(); }); // the heap before the program starts: remains of the console's start-up
		addHook(0x8c01b834, [=](u32) { if (isGame()) { stack(); cx->cycles -= rnd() % 400000; } }); // every picture takes up to 2 ms longer
		if (!fns.empty()) { std::ifstream f(fns); std::string l; while (std::getline(f, l)) { u32 a = strtoul(l.c_str(), 0, 16); if (hookmap[(a & 0xffffff) >> 1]) continue; addHook(a, [=](u32) { u32 sp = cx->r[15] & 0xffffff; if (isGame() && sp > 0xc100 && sp <= 0xf400) for (u32 a = sp - 0xc0; a < sp; a += 4) *(u32 *)(ram + a) = rnd(); }); } }
		return true; }
	if (cmd == "cross") { // cross <prefix> <pad script or -> <n1,n2,...> [record|replay <file>]: for verify/cross.mjs: controller input as a function of the simulation step ('from-to_key=value,...;...'), RAM and sound RAM at the
		// start of the given steps. record/replay: the sound chip reports finished sounds by an interrupt at any point within a step; these reports are held back until the start of the next step, and either written to
		// the file (step, voice) or taken from it, so that all runs, and the engine, see the same reports at the same moment.
		std::string p, script, list, mode, file; ss >> p >> script >> list >> mode >> file; tick = 0; struct Seg { u32 a, b; int v[5]; }; static std::vector<Seg> segs; segs.clear(); static std::set<u32> want; want.clear(); { std::istringstream l(list); std::string x; while (std::getline(l, x, ',')) want.insert(atoi(x.c_str())); }
		if (script[0] == '@') { std::ifstream f(script.substr(1)); std::string t((std::istreambuf_iterator<char>(f)), {}); script = t; for (char &c : script) if (c == ' ') c = '_'; else if (c == '\n') c = ';'; }
		{ std::istringstream l(script); std::string x; while (std::getline(l, x, ';')) { Seg g = {0, 0, {0, 0, 0, 128, 128}}; char rest[200] = ""; if (sscanf(x.c_str(), "%u-%u_%199s", &g.a, &g.b, rest) < 3) continue; std::istringstream r(rest); std::string kv; while (std::getline(r, kv, ',')) { auto e = kv.find('='); std::string k = kv.substr(0, e); g.v[k == "buttons" ? 0 : k == "rt" ? 1 : k == "lt" ? 2 : k == "x" ? 3 : 4] = atoi(kv.c_str() + e + 1); } segs.push_back(g); } }
		static bool sync, record, busy; static std::multimap<u32, u32> reports; static std::vector<u32> queue, now; static FILE *rf; static Ctx keep; sync = !mode.empty(); record = mode == "record"; busy = false; if (record) rf = fopen(file.c_str(), "w"); else if (sync) { std::ifstream f(file); u32 t, v; while (f >> t >> v) reports.insert({t, v}); }
		static bool manual; manual = getenv("MANUAL") && *getenv("MANUAL"); // MANUAL=1: manual gears, as Engine.gears in web/engine.js
		addHook(0x8c2199b8, [=](u32) { if (!isGame()) return; if (manual) { auto w = [](u32 a) { return a >> 24 == 0x8c ? R32(a) : 0; }; u32 g = w(0x8c2ab468), s = g ? w(w(w(g + 0x48)) + 8) : 0; if (s >> 24 == 0x8c) { R32(s + 0xc) = 0; manual = false; } } int v[5] = {0, 0, 0, 128, 128}; static size_t at; if (at >= segs.size() || segs[at].a > tick) at = 0; while (at < segs.size() && tick >= segs[at].b) at++; for (size_t i = at; i < segs.size() && segs[i].a <= tick; i++) if (tick < segs[i].b) memcpy(v, segs[i].v, sizeof v); u32 f = R32(0x8c2b88f8 + 8); if ((f >> 24 & 0x1f) != 0x0c || f % 4) return; R32(f + 8) = (~v[0] & 0xffff) | v[1] << 16 | v[2] << 24; R32(f + 12) = v[3] | v[4] << 8 | 0x80800000; });
		if (!sync) addHook(0x8c18c084, [=](u32) { if (!isGame()) return; static u32 keep, in; keep = R32(R32(R32(0x8c26c238))); in = 1; addHook(cx->pr, [=](u32) { if (in) R32(R32(R32(0x8c26c238))) = keep; in = 0; }); }); // collision sounds draw from the effects' random numbers depending on when the sound chip has finished: leave the state unchanged (hookbuild.sh does the same with the engine)
		else addHook(0x8c177e9c, [=](u32) { if (!isGame() || !tick || cx->r[4] >= R32(0x8c2b52d4)) return; if (record) queue.push_back(cx->r[4]); cx->r[4] = 127; if (R32(0x8c20d42c)) printf("handler for other reports!\n"); });
		if (sync) addHook(0x8c17246c, [=](u32) { if (!isGame()) return; u32 q = R32(0x8c2b551c), at = R32(q + 4); if (R32(q + at * 580 + 152 + 0x1c) >= 31 && ((at + 1) & (R32(q + 8) - 1)) == R32(q)) { cx->r[0] = 1; cx->pc = cx->pr; } }); // the queue of commands for the sound chip is full, again depending on the speed of the processor: the game does not get to know it
		addHook(0x8c01ad60, [=](u32) { if (!isGame()) return;
			if (!busy) { tick++; now.clear(); if (record) { now.swap(queue); for (u32 v : now) fprintf(rf, "%u %u\n", tick, v); fflush(rf); } else if (sync) { auto r = reports.equal_range(tick); for (auto i = r.first; i != r.second; ++i) now.push_back(i->second); } keep = *cx; }
			if (!now.empty()) { cx->r[4] = now[0]; now.erase(now.begin()); cx->pr = 0x8c01ad60; cx->pc = 0x8c177e9c; busy = true; return; /* (the hook of that function does not fire for a redirected call) */ }
			if (busy) { busy = false; memcpy(cx->r, keep.r, sizeof keep.r); memcpy(cx->fr, keep.fr, sizeof keep.fr); memcpy(cx->xf, keep.xf, sizeof keep.xf); cx->mac = keep.mac; cx->pr = keep.pr; cx->fpul = keep.fpul; cx->sr_T = keep.sr_T; }
			if (!want.count(tick)) return; std::string q = p + std::to_string(tick); wr(q + ".ram", ram, 16 << 20); printf("step %u frame %llu cycles %llu sp %08x\n", tick, (unsigned long long)frameNo, (unsigned long long)oracle_cycles(), cx->r[15]); if (tick >= *want.rbegin()) { fflush(stdout); _exit(0); } }); return true; }
	if (cmd == "rumble") { // rumble <file>: what the game sends to a vibration pack: simulation step, unit, 'c' (set condition) or 'w' (auto-stop time), data word
		std::string p; ss >> p; static FILE *f; f = fopen(p.c_str(), "w"); addHook(0x8c219bfc, [=](u32) { if (isGame() && cx->r[5] == 256) { fprintf(f, "%u %u c %08x\n", tick, cx->r[4], R32(cx->r[6])); fflush(f); } });
		addHook(0x8c219b50, [=](u32) { if (isGame() && cx->r[5] == 256) { fprintf(f, "%u %u w %08x\n", tick, cx->r[4], R32(R32(cx->r[15] + 4))); fflush(f); } }); return true; }
	if (cmd == "clearat") { // clearat <addr> <nth> [from to]: at the nth arrival at this address forget everything recorded so far, and clear a RAM range (leftovers of the previous program)
		u32 a, n = 1, from = 0, to = 0; ss >> std::hex >> a >> std::dec >> n >> std::hex >> from >> to; static u32 k; k = 0; auto old = hookFns.count(a & 0xffffff) ? hookFns[a & 0xffffff] : nullptr;
		addHook(a, [=](u32 pc) { if (isGame() && ++k == n) { hist.clear(); if (cov) memset(cov, 0, 32 << 20); if (to > from) memset(ram + (from & 0xffffff), 0, to - from); printf("cleared\n"); } if (old) old(pc); }); return true;
	}
	if (cmd == "unhook") { hookFns.clear(); memset(hookmap, 0, 8 << 20); if (!cov) oracle_hooks(nullptr, nullptr, hookCb); return true; }
	return false;
}
