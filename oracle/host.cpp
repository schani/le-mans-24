// Headless libretro frontend for the patched Flycast core ("the oracle").
// Reads commands from stdin (one per line) and drives the original game deterministically.
#include <dlfcn.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl32.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
#include <cstdarg>
#include <map>
#include <set>
#include <string>
#include <vector>
#include <sstream>
#include <iostream>
#include <fstream>
#include <functional>
#include <zlib.h>
#include "libretro.h"
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32; typedef int32_t s32; typedef uint64_t u64;
struct Ctx { // mirrors flycast Sh4Context
	u8 sq[64]; float xf[16]; float fr[16]; u32 r[16]; u64 mac; u32 r_bank[8]; u32 gbr, ssr, spc, sgr, dbr, vbr, pr, fpul, pc, jdyn; u32 sr_T; u32 sr; u32 fpscr; u32 old_sr, old_fpscr, running; int sched; u32 pend, temp; int cycles;
};
#define SYM(n) decltype(&n) p_##n;
static void *so;
template <class T> static T sym(const char *n) { T t = (T)dlsym(so, n); if (!t) { fprintf(stderr, "missing %s\n", n); exit(1); } return t; }
static std::map<std::string, std::string> opts; static bool optsNew;
static retro_hw_render_callback hw;
static GLuint fbo, tex, rbo; static int fbw = 640, fbh = 480;
static bool verbose = false;
static std::string sysdir = "build/oracle-sys";
static u16 buttons; static int16_t lx, ly, lt, rt;
static std::vector<int16_t> audio; static bool audioRec = false; static u64 frameNo = 0;

static void logcb(enum retro_log_level l, const char *fmt, ...) { if (!verbose && l < RETRO_LOG_ERROR) return; va_list a; va_start(a, fmt); vfprintf(stderr, fmt, a); va_end(a); }
static uintptr_t get_fb() { return fbo; }
static retro_proc_address_t get_proc(const char *n) { return (retro_proc_address_t)eglGetProcAddress(n); }
static bool env(unsigned cmd, void *data) {
	switch (cmd) {
	case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((retro_log_callback *)data)->log = logcb; return true;
	case RETRO_ENVIRONMENT_GET_VARIABLE: { auto v = (retro_variable *)data; auto i = opts.find(v->key); if (i == opts.end()) { v->value = nullptr; return false; } v->value = i->second.c_str(); return true; }
	case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: *(bool *)data = optsNew; optsNew = false; return true;
	case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)data = sysdir.c_str(); return true;
	case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
	case RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER: *(unsigned *)data = RETRO_HW_CONTEXT_OPENGL_CORE; return true;
	case RETRO_ENVIRONMENT_SET_HW_RENDER: { auto h = (retro_hw_render_callback *)data; h->get_current_framebuffer = get_fb; h->get_proc_address = get_proc; hw = *h; return h->context_type == RETRO_HW_CONTEXT_OPENGL_CORE || h->context_type == RETRO_HW_CONTEXT_OPENGL; }
	case RETRO_ENVIRONMENT_SET_MESSAGE: fprintf(stderr, "[msg] %s\n", ((retro_message *)data)->msg); return true;
	case RETRO_ENVIRONMENT_SHUTDOWN: fprintf(stderr, "core shutdown\n"); return true;
	default: return false;
	}
}
static void video(const void *, unsigned w, unsigned h, size_t) { if (w) fbw = w, fbh = h; }
static void au1(int16_t l, int16_t r) { if (audioRec) audio.push_back(l), audio.push_back(r); }
static size_t aub(const int16_t *d, size_t n) { if (audioRec) audio.insert(audio.end(), d, d + n * 2); return n; }
static void poll() {}
static int16_t input(unsigned port, unsigned dev, unsigned idx, unsigned id) {
	if (port) return 0;
	if ((dev & 0xff) == RETRO_DEVICE_JOYPAD) { if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return buttons; return (buttons >> id) & 1; }
	if ((dev & 0xff) == RETRO_DEVICE_ANALOG) {
		if (idx == RETRO_DEVICE_INDEX_ANALOG_LEFT) return id == RETRO_DEVICE_ID_ANALOG_X ? lx : ly;
		if (idx == RETRO_DEVICE_INDEX_ANALOG_BUTTON) return id == RETRO_DEVICE_ID_JOYPAD_L2 ? lt : id == RETRO_DEVICE_ID_JOYPAD_R2 ? rt : (buttons >> id & 1) * 0x7fff;
	}
	return 0;
}
static void png(const char *path, int w, int h, const std::vector<u8> &rgb) {
	std::vector<u8> raw; for (int y = 0; y < h; y++) { raw.push_back(0); raw.insert(raw.end(), rgb.begin() + y * w * 3, rgb.begin() + (y + 1) * w * 3); }
	uLongf n = compressBound(raw.size()); std::vector<u8> z(n); compress(z.data(), &n, raw.data(), raw.size());
	FILE *f = fopen(path, "wb"); if (!f) return; fwrite("\x89PNG\r\n\x1a\n", 1, 8, f);
	auto be = [](u8 *p, u32 v) { p[0] = v >> 24; p[1] = v >> 16; p[2] = v >> 8; p[3] = v; };
	auto chunk = [&](const char *t, const u8 *d, u32 len) { u8 b[4]; be(b, len); fwrite(b, 1, 4, f); std::vector<u8> c(t, t + 4); c.insert(c.end(), d, d + len); fwrite(c.data(), 1, c.size(), f); be(b, crc32(0, c.data(), c.size())); fwrite(b, 1, 4, f); };
	u8 ih[13] = {}; be(ih, w); be(ih + 4, h); ih[8] = 8; ih[9] = 2; chunk("IHDR", ih, 13); chunk("IDAT", z.data(), n); chunk("IEND", nullptr, 0); fclose(f);
}
static void wr(const std::string &p, const void *d, size_t n) { FILE *f = fopen(p.c_str(), "wb"); if (!f) { perror(p.c_str()); return; } fwrite(d, 1, n, f); fclose(f); }
static u8 *ram; static Ctx *cx; static u8 *hookmap; static u32 *cov;
static void (*oracle_hooks)(u8 *, u32 *, void (*)(void *, u32)); static void (*oracle_interp)(int); static u64 (*oracle_cycles)();
static void (*core_run)();
#define R32(a) (*(u32 *)(ram + ((a) & 0xffffff)))
#define RF(a) (*(float *)(ram + ((a) & 0xffffff)))
#include "trace.h"
int main(int argc, char **argv) {
	std::string core = "build/ext/flycast/build-lr/flycast_libretro.so", game;
	std::vector<std::string> pre;
	for (int i = 1; i < argc; i++) { std::string a = argv[i]; if (a == "-v") verbose = true; else if (a == "-core") core = argv[++i]; else if (a == "-sys") sysdir = argv[++i]; else if (a == "-o") { std::string kv = argv[++i]; auto e = kv.find('='); opts[kv.substr(0, e)] = kv.substr(e + 1); } else game = a; }
	auto def = [&](const char *k, const char *v) { if (!opts.count(k)) opts[k] = v; };
	def("reicast_threaded_rendering", "disabled"); def("reicast_internal_resolution", "640x480"); def("reicast_hle_bios", "enabled"); def("reicast_region", "USA"); def("reicast_broadcast", "NTSC"); def("reicast_language", "English"); def("reicast_enable_dsp", "enabled"); def("reicast_cable_type", "VGA"); def("reicast_boot_to_bios", "disabled"); def("reicast_gdrom_fast_loading", "disabled"); def("reicast_analog_stick_deadzone", "0%"); def("reicast_trigger_deadzone", "0%"); def("reicast_digital_triggers", "disabled"); def("reicast_auto_skip_frame", "disabled"); def("reicast_device_port1_slot1", "VMU");
	so = dlopen(core.c_str(), RTLD_NOW); if (!so) { fprintf(stderr, "%s\n", dlerror()); return 1; }
	EGLDisplay dpy = eglGetPlatformDisplay(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, nullptr);
	if (!eglInitialize(dpy, nullptr, nullptr)) { fprintf(stderr, "egl init failed\n"); return 1; }
	EGLint ca[] = {EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT, EGL_NONE}; EGLConfig cfg; EGLint nc; eglChooseConfig(dpy, ca, &cfg, 1, &nc);
	eglBindAPI(EGL_OPENGL_API);
	EGLint xa[] = {EGL_CONTEXT_MAJOR_VERSION, 4, EGL_CONTEXT_MINOR_VERSION, 3, EGL_CONTEXT_OPENGL_PROFILE_MASK, EGL_CONTEXT_OPENGL_CORE_PROFILE_BIT, EGL_NONE};
	EGLContext c = eglCreateContext(dpy, nc ? cfg : nullptr, EGL_NO_CONTEXT, xa); if (!eglMakeCurrent(dpy, EGL_NO_SURFACE, EGL_NO_SURFACE, c)) { fprintf(stderr, "egl ctx failed %x\n", eglGetError()); return 1; }
	glGenTextures(1, &tex); glBindTexture(GL_TEXTURE_2D, tex); glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, 640, 480, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
	glGenRenderbuffers(1, &rbo); glBindRenderbuffer(GL_RENDERBUFFER, rbo); glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, 640, 480);
	glGenFramebuffers(1, &fbo); glBindFramebuffer(GL_FRAMEBUFFER, fbo); glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0); glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, rbo);
	sym<void (*)(retro_environment_t)>("retro_set_environment")(env);
	sym<void (*)(retro_video_refresh_t)>("retro_set_video_refresh")(video); sym<void (*)(retro_audio_sample_t)>("retro_set_audio_sample")(au1); sym<void (*)(retro_audio_sample_batch_t)>("retro_set_audio_sample_batch")(aub); sym<void (*)(retro_input_poll_t)>("retro_set_input_poll")(poll); sym<void (*)(retro_input_state_t)>("retro_set_input_state")(input);
	sym<void (*)()>("retro_init")();
	retro_game_info gi{}; gi.path = game.c_str();
	if (!sym<bool (*)(const retro_game_info *)>("retro_load_game")(&gi)) { fprintf(stderr, "load failed\n"); return 1; }
	hw.context_reset(); sym<void (*)(unsigned, unsigned)>("retro_set_controller_port_device")(0, RETRO_DEVICE_JOYPAD);
	if (getenv("PACK") && *getenv("PACK")) { opts["reicast_device_port1_slot1"] = "None"; opts["reicast_device_port1_slot2"] = "Purupuru"; optsNew = true; } // with a Jump Pack in the controller; otherwise its slots are empty
	auto run = core_run = sym<void (*)()>("retro_run"); oracle_hooks = sym<decltype(oracle_hooks)>("retro_oracle_hooks"); oracle_interp = sym<decltype(oracle_interp)>("retro_oracle_interp"); oracle_cycles = sym<decltype(oracle_cycles)>("retro_oracle_cycles");
	auto getp = [&](const char *n) { return sym<u8 *(*)()>(n)(); };
	std::string line; printf("ready\n"); fflush(stdout);
	while (std::getline(std::cin, line)) {
		std::istringstream ss(line); std::string cmd; if (!(ss >> cmd) || cmd[0] == '#') continue;
		if (cmd == "quit") break;
		ram = getp("retro_oracle_ram"); cx = (Ctx *)getp("retro_oracle_ctx");
		if (cmd == "run") { int n = 1; ss >> n; for (int i = 0; i < n; i++) { run(); frameNo++; } }
		else if (cmd == "pad") { buttons = 0; lx = ly = lt = rt = 0; std::string t; static const std::map<std::string, int> m = {{"a", 0}, {"x", 1}, {"select", 2}, {"start", 3}, {"up", 4}, {"down", 5}, {"left", 6}, {"right", 7}, {"b", 8}, {"y", 9}};
			while (ss >> t) { auto e = t.find('='); if (e != std::string::npos) { int v = atoi(t.c_str() + e + 1); std::string k = t.substr(0, e); if (k == "lx") lx = v; if (k == "ly") ly = v; if (k == "lt") lt = v; if (k == "rt") rt = v; } else if (m.count(t)) buttons |= 1 << m.at(t); else printf("? %s\n", t.c_str()); } }
		else if (cmd == "shot") { std::string p; ss >> p; std::vector<u8> px(fbw * fbh * 4), rgb(fbw * fbh * 3); glBindFramebuffer(GL_READ_FRAMEBUFFER, fbo); glPixelStorei(GL_PACK_ALIGNMENT, 1); glReadPixels(0, 0, fbw, fbh, GL_RGBA, GL_UNSIGNED_BYTE, px.data()); bool flip = hw.bottom_left_origin; for (int y = 0; y < fbh; y++) for (int x = 0; x < fbw; x++) for (int k = 0; k < 3; k++) rgb[(y * fbw + x) * 3 + k] = px[((flip ? fbh - 1 - y : y) * fbw + x) * 4 + k]; png(p.c_str(), fbw, fbh, rgb); }
		else if (cmd == "save") { std::string p; ss >> p; size_t n = sym<size_t (*)()>("retro_serialize_size")(); std::vector<u8> b(n); bool ok = sym<bool (*)(void *, size_t)>("retro_serialize")(b.data(), n); if (ok) wr(p, b.data(), n); else printf("save failed\n"); }
		else if (cmd == "load") { std::string p; ss >> p; std::ifstream f(p, std::ios::binary); std::string b((std::istreambuf_iterator<char>(f)), {}); if (!sym<bool (*)(const void *, size_t)>("retro_unserialize")(b.data(), b.size())) printf("load failed\n"); }
		else if (cmd == "ram") { std::string p; ss >> p; wr(p, ram, 16 << 20); }
		else if (cmd == "aram") { std::string p; ss >> p; wr(p, getp("retro_oracle_aram"), 2 << 20); }
		else if (cmd == "vram") { std::string p; ss >> p; wr(p, getp("retro_oracle_vram"), 8 << 20); }
		else if (cmd == "interp") { int n = 1; ss >> n; oracle_interp(n); }
		else if (cmd == "r32" || cmd == "rf") { u32 a, n = 1; ss >> std::hex >> a >> std::dec >> n; for (u32 i = 0; i < n; i++) { if (cmd == "rf") printf("%g ", RF(a + i * 4)); else printf("%08x ", R32(a + i * 4)); } printf("\n"); }
		else if (cmd == "w32") { u32 a, v; ss >> std::hex >> a >> v; R32(a) = v; }
		else if (cmd == "wf") { u32 a; float v; ss >> std::hex >> a >> std::dec >> v; RF(a) = v; }
		else if (cmd == "regs") { printf("pc %08x pr %08x sr %08x fpscr %08x gbr %08x vbr %08x\n", cx->pc, cx->pr, cx->sr, cx->fpscr, cx->gbr, cx->vbr); for (int i = 0; i < 16; i++) printf("r%d=%08x ", i, cx->r[i]); printf("\n"); }
		else if (cmd == "cycles") printf("%llu frame %llu\n", (unsigned long long)oracle_cycles(), (unsigned long long)frameNo);
		else if (cmd == "audio") { std::string p; ss >> p; if (p == "start") { audio.clear(); audioRec = true; } else { audioRec = false; wr(p, audio.data(), audio.size() * 2); printf("audio samples %zu\n", audio.size() / 2); } }
		else if (cmd == "echo") { std::string r; std::getline(ss, r); printf("%s\n", r.c_str()); }
		else if (!traceCommand(cmd, ss)) printf("unknown command %s\n", cmd.c_str());
		fflush(stdout);
	}
	fflush(stdout); _exit(0);
}
