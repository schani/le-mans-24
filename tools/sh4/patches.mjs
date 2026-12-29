// Hand-made corrections to generated functions: [address, text to find, replacement]. Each one documents why.
export const patches = [
  // The loading screen looks up "keyLOADING" in a string table that is empty in this release. The original does not check and reads
  // through the end marker into its caller's saved register r14 (the small font), and prints whatever is there.
  [0x8c0a5190, '  fn_8c0a5450();', '  I(sp, -4) = i_2; // saved register, read by mistake in the callee (missing string)\n  fn_8c0a5450();'],
  // printf of floating point numbers: single to double precision (upper word, lower word); the only use of that instruction
  [0x8c0148ec, 'fn_8c014ab4(sp + 0x0, f32(I(sp, 0x8)) * 1.6504999f, f_1);', 'return (i32)((double)I(sp, 0x8) * __builtin_bit_cast(double, (u64)(u32)I(0x8c014a28) << 32 | (u32)I(0x8c014a2c)));'], // double arithmetic: exponent * log10(2)
  [0x8c0157ec, '  ASM(fcnvsd);', '  { u64 d = __builtin_bit_cast(u64, (double)f_4.v); f2.v = __builtin_bit_cast(float, (u32)(d >> 32)); f_4.v = __builtin_bit_cast(float, (u32)d); }'],
];
