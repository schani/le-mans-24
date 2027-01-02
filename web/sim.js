// The new simulation (engine/sim) for JavaScript, in the page, in a worker and in Node: its functions, and its cars, inputs and answers as objects whose fields are the numbers in its memory.
import { FIELDS } from './simfields.js';
// a class for each structure: single numbers can be read and written, groups are Float64Arrays, structures in it objects of their own
const made = {}; function kind(name) { if (made[name]) return made[name]; const { size, fields } = FIELDS[name];
  const C = class { constructor(all, at) { this.numbers = all.subarray(at, at + size); for (const [f, k, n, inner] of fields) if (inner) this[f] = Array.from({ length: n }, (_, i) => new (kind(inner))(all, at + k + i * FIELDS[inner].size)); else if (n) this[f] = all.subarray(at + k, at + k + n); } };
  for (const [f, k, n] of fields) if (!n) Object.defineProperty(C.prototype, f, { get() { return this.numbers[k]; }, set(v) { this.numbers[k] = v; }, enumerable: true }); return made[name] = C; }
const text = new TextEncoder();
export async function openSim(program) { const res = await WebAssembly.instantiate(program, {}), e = (res.instance ?? res).exports; e.__wasm_call_ctors?.(); const bytes = new Uint8Array(e.memory.buffer), all = new Float64Array(e.memory.buffer);
  const list = (name, address, n) => Array.from({ length: n }, (_, i) => new (kind(name))(all, address / 8 + i * FIELDS[name].size)), CARS = 24, CONES = 128;
  const files = (...given) => { e.sim_room(-1); return given.flatMap(g => { const b = typeof g === 'string' ? text.encode(g) : new Uint8Array(g.buffer ?? g, g.byteOffset ?? 0, g.byteLength), at = e.sim_room(b.length); bytes.set(b, at); return [at, b.length]; }); };
  const cones = xyz => { if (!xyz?.length) return e.sim_cones(0, 0); const n = Math.min(CONES, Math.floor(xyz.length / 3)); e.sim_room(-1); const at = e.sim_room(n * 24); all.set(xyz.subarray ? xyz.subarray(0, n * 3) : xyz.slice(0, n * 3), at >> 3); return e.sim_cones(at, n); };
  e.sim_new(0); const ground = list('SimGround', e.sim_ask_ground(0, 0, 0), 1)[0], line = list('SimLine', e.sim_ask_line(0, 0, 0), 1)[0], road = list('SimRoad', e.sim_ask_road(0, 0, 0), 1)[0];
  return { e, weather: list('SimWeather', e.sim_weathers(), 1)[0], inputs: list('SimInput', e.sim_inputs(), CARS), poses: list('SimPose', e.sim_poses(), CARS), cars: list('SimCarState', e.sim_cars(), CARS), events: list('SimEvent', e.sim_events(), 64), funs: e.sim_funs ? list('SimFun', e.sim_funs(), CARS) : null, coneStates: list('SimCone', e.sim_cone_states(), CONES),
    clear: (inner = 0) => e.sim_new(inner), step: () => e.sim_step(), place: (slot, x, y, z, heading, speed = 0) => e.sim_place(slot, x, y, z, heading, speed), service: (slot, fuel = -1, tyres = 1) => e.sim_service(slot, fuel, tyres), eventCount: () => e.sim_event_count(), cones, coneCount: () => e.sim_cone_count(),
    track: (collision, racingLine) => e.sim_track(...files(collision, racingLine)), car: (slot, physics, name, { trim = 0.5, fuel = -1 } = {}) => e.sim_car(slot, ...files(physics, name), trim, fuel), lock: slot => e.sim_lock?.(slot) ?? 0,
    ground: (x, y, z) => (e.sim_ask_ground(x, y, z), ground), line: (x, y, z) => (e.sim_ask_line(x, y, z), line), road: (x, y, z) => (e.sim_ask_road(x, y, z), road), wall: (x, y, z, dx, dy, far = 100) => e.sim_ask_wall(x, y, z, dx, dy, far),
    // a moment to come back to
    save: () => bytes.slice(e.sim_world(), e.sim_world() + e.sim_world_size()), restore: moment => bytes.set(moment, e.sim_world()) }; }
