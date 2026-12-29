// SH-4 instruction decoder. decode(op) -> { o: mnemonic, n, m, d, i } (d/i sign-/zero-extended as the ISA specifies, scaled)
const T = `
0000nnnn00000010 stc.sr
0000nnnn00010010 stc.gbr
0000nnnn00100010 stc.vbr
0000nnnn00110010 stc.ssr
0000nnnn01000010 stc.spc
0000nnnn1mmm0010 stc.bank
0000nnnn00000011 bsrf B
0000nnnn00100011 braf B
0000nnnn10000011 pref
0000nnnn10010011 ocbi
0000nnnn10100011 ocbp
0000nnnn10110011 ocbwb
0000nnnn11000011 movca.l
0000nnnnmmmm0100 mov.brm,@r0n
0000nnnnmmmm0101 mov.wrm,@r0n
0000nnnnmmmm0110 mov.lrm,@r0n
0000nnnnmmmm0111 mul.l
0000000000001000 clrt
0000000000011000 sett
0000000000101000 clrmac
0000000000111000 ldtlb
0000000001001000 clrs
0000000001011000 sets
0000000000001001 nop
0000000000011001 div0u
0000nnnn00101001 movt
0000nnnn00001010 sts.mach
0000nnnn00011010 sts.macl
0000nnnn00101010 sts.pr
0000nnnn00111010 stc.sgr
0000nnnn01011010 sts.fpul
0000nnnn01101010 sts.fpscr
0000nnnn11111010 stc.dbr
0000000000001011 rts B
0000000000011011 sleep
0000000000101011 rte B
0000nnnnmmmm1100 mov.b@r0m,rn
0000nnnnmmmm1101 mov.w@r0m,rn
0000nnnnmmmm1110 mov.l@r0m,rn
0000nnnnmmmm1111 mac.l
0001nnnnmmmmdddd mov.lrm,@dn 4
0010nnnnmmmm0000 mov.brm,@rn
0010nnnnmmmm0001 mov.wrm,@rn
0010nnnnmmmm0010 mov.lrm,@rn
0010nnnnmmmm0100 mov.brm,@-rn
0010nnnnmmmm0101 mov.wrm,@-rn
0010nnnnmmmm0110 mov.lrm,@-rn
0010nnnnmmmm0111 div0s
0010nnnnmmmm1000 tst
0010nnnnmmmm1001 and
0010nnnnmmmm1010 xor
0010nnnnmmmm1011 or
0010nnnnmmmm1100 cmp/str
0010nnnnmmmm1101 xtrct
0010nnnnmmmm1110 mulu.w
0010nnnnmmmm1111 muls.w
0011nnnnmmmm0000 cmp/eq
0011nnnnmmmm0010 cmp/hs
0011nnnnmmmm0011 cmp/ge
0011nnnnmmmm0100 div1
0011nnnnmmmm0101 dmulu.l
0011nnnnmmmm0110 cmp/hi
0011nnnnmmmm0111 cmp/gt
0011nnnnmmmm1000 sub
0011nnnnmmmm1010 subc
0011nnnnmmmm1011 subv
0011nnnnmmmm1100 add
0011nnnnmmmm1101 dmuls.l
0011nnnnmmmm1110 addc
0011nnnnmmmm1111 addv
0100nnnn00000000 shll
0100nnnn00010000 dt
0100nnnn00100000 shal
0100nnnn00000001 shlr
0100nnnn00010001 cmp/pz
0100nnnn00100001 shar
0100nnnn00000010 sts.l.mach
0100nnnn00010010 sts.l.macl
0100nnnn00100010 sts.l.pr
0100nnnn00000011 stc.l.sr
0100nnnn00010011 stc.l.gbr
0100nnnn00100011 stc.l.vbr
0100nnnn00110011 stc.l.ssr
0100nnnn01000011 stc.l.spc
0100nnnn1mmm0011 stc.l.bank
0100nnnn00000100 rotl
0100nnnn00100100 rotcl
0100nnnn00000101 rotr
0100nnnn00010101 cmp/pl
0100nnnn00100101 rotcr
0100nnnn00000110 lds.l.mach
0100nnnn00010110 lds.l.macl
0100nnnn00100110 lds.l.pr
0100nnnn00000111 ldc.l.sr
0100nnnn00010111 ldc.l.gbr
0100nnnn00100111 ldc.l.vbr
0100nnnn00110111 ldc.l.ssr
0100nnnn01000111 ldc.l.spc
0100nnnn1mmm0111 ldc.l.bank
0100nnnn00001000 shll2
0100nnnn00011000 shll8
0100nnnn00101000 shll16
0100nnnn00001001 shlr2
0100nnnn00011001 shlr8
0100nnnn00101001 shlr16
0100nnnn00001010 lds.mach
0100nnnn00011010 lds.macl
0100nnnn00101010 lds.pr
0100nnnn01010010 sts.l.fpul
0100nnnn01100010 sts.l.fpscr
0100nnnn00110010 stc.l.sgr
0100nnnn11110010 stc.l.dbr
0100nnnn01010110 lds.l.fpul
0100nnnn01100110 lds.l.fpscr
0100nnnn11110110 ldc.l.dbr
0100nnnn01011010 lds.fpul
0100nnnn01101010 lds.fpscr
0100nnnn11111010 ldc.dbr
0100nnnn00001011 jsr B
0100nnnn00011011 tas.b
0100nnnn00101011 jmp B
0100nnnnmmmm1100 shad
0100nnnnmmmm1101 shld
0100nnnn00001110 ldc.sr
0100nnnn00011110 ldc.gbr
0100nnnn00101110 ldc.vbr
0100nnnn00111110 ldc.ssr
0100nnnn01001110 ldc.spc
0100nnnn1mmm1110 ldc.bank
0100nnnnmmmm1111 mac.w
0101nnnnmmmmdddd mov.l@dm,rn 4
0110nnnnmmmm0000 mov.b@rm,rn
0110nnnnmmmm0001 mov.w@rm,rn
0110nnnnmmmm0010 mov.l@rm,rn
0110nnnnmmmm0011 mov
0110nnnnmmmm0100 mov.b@rm+,rn
0110nnnnmmmm0101 mov.w@rm+,rn
0110nnnnmmmm0110 mov.l@rm+,rn
0110nnnnmmmm0111 not
0110nnnnmmmm1000 swap.b
0110nnnnmmmm1001 swap.w
0110nnnnmmmm1010 negc
0110nnnnmmmm1011 neg
0110nnnnmmmm1100 extu.b
0110nnnnmmmm1101 extu.w
0110nnnnmmmm1110 exts.b
0110nnnnmmmm1111 exts.w
0111nnnniiiiiiii add# S
10000000nnnndddd mov.br0,@dn 1
10000001nnnndddd mov.wr0,@dn 2
10000100mmmmdddd mov.b@dm,r0 1
10000101mmmmdddd mov.w@dm,r0 2
10001000iiiiiiii cmp/eq# S
10001001dddddddd bt S2
10001011dddddddd bf S2
10001101dddddddd bt/s S2 B
10001111dddddddd bf/s S2 B
1001nnnndddddddd mov.w@pc,rn 2
1010dddddddddddd bra S2 B
1011dddddddddddd bsr S2 B
11000000dddddddd mov.br0,@gbr 1
11000001dddddddd mov.wr0,@gbr 2
11000010dddddddd mov.lr0,@gbr 4
11000011iiiiiiii trapa
11000100dddddddd mov.b@gbr,r0 1
11000101dddddddd mov.w@gbr,r0 2
11000110dddddddd mov.l@gbr,r0 4
11000111dddddddd mova 4
11001000iiiiiiii tst#
11001001iiiiiiii and#
11001010iiiiiiii xor#
11001011iiiiiiii or#
11001100iiiiiiii tst.b#
11001101iiiiiiii and.b#
11001110iiiiiiii xor.b#
11001111iiiiiiii or.b#
1101nnnndddddddd mov.l@pc,rn 4
1110nnnniiiiiiii mov# S
1111nnnnmmmm0000 fadd
1111nnnnmmmm0001 fsub
1111nnnnmmmm0010 fmul
1111nnnnmmmm0011 fdiv
1111nnnnmmmm0100 fcmp/eq
1111nnnnmmmm0101 fcmp/gt
1111nnnnmmmm0110 fmov@r0m,fn
1111nnnnmmmm0111 fmovfm,@r0n
1111nnnnmmmm1000 fmov@rm,fn
1111nnnnmmmm1001 fmov@rm+,fn
1111nnnnmmmm1010 fmovfm,@rn
1111nnnnmmmm1011 fmovfm,@-rn
1111nnnnmmmm1100 fmov
1111nnnnmmmm1110 fmac
1111nnnn00001101 fsts
1111nnnn00011101 flds
1111nnnn00101101 float
1111nnnn00111101 ftrc
1111nnnn01001101 fneg
1111nnnn01011101 fabs
1111nnnn01101101 fsqrt
1111nnnn01111101 fsrra
1111nnnn10001101 fldi0
1111nnnn10011101 fldi1
1111nnnn10101101 fcnvsd
1111nnnn10111101 fcnvds
1111nnnn11101101 fipr
1111nnn011111101 fsca
1111nn0111111101 ftrv
1111101111111101 frchg
1111001111111101 fschg`.trim().split('\n').map(l => {
  const [pat, name, ...fl] = l.split(' ');
  let mask = 0, val = 0; const sh = {};
  for (let i = 0; i < 16; i++) { const c = pat[i], b = 15 - i; if (c === '0' || c === '1') { mask |= 1 << b; if (c === '1') val |= 1 << b; } else { sh[c] ??= { lo: b, w: 0 }; sh[c].lo = b; sh[c].w++; } }
  const scale = +(fl.find(f => /^\d$/.test(f)) ?? 1);
  return { mask, val, name, sh, scale, signed: fl.includes('S') || fl.includes('S2'), s2: fl.includes('S2'), delay: fl.includes('B') };
});
const cache = new Array(65536);
export function decode(op) { if (op === 0) return { o: 'nop0' }; if (op === 0x3b) return { o: 'nop' }; // 0000 pads some delay slots; 003b = BRK after assertion failures
 
  if (cache[op] !== undefined) return cache[op];
  for (const t of T) if ((op & t.mask) === t.val) {
    const r = { op, o: t.name, delay: t.delay };
    for (const k in t.sh) { let v = (op >> t.sh[k].lo) & ((1 << t.sh[k].w) - 1); if (k === 'd' || k === 'i') { if (t.signed) v = (v << (32 - t.sh[k].w)) >> (32 - t.sh[k].w); v *= t.s2 ? 2 : t.scale; } r[k] = v; }
    return (cache[op] = r);
  }
  return (cache[op] = null);
}
export function target(ins, pc) { // branch / pc-relative target
  switch (ins.o) {
    case 'bt': case 'bf': case 'bt/s': case 'bf/s': case 'bra': case 'bsr': return pc + 4 + ins.d;
    case 'mov.w@pc,rn': return pc + 4 + ins.d;
    case 'mov.l@pc,rn': case 'mova': return pc - (pc & 3) + 4 + ins.d;
  }
}
export function text(ins, pc, lit) {
  if (!ins) return '.word';
  const { o, n, m, d, i } = ins, h = v => '0x' + (v >>> 0).toString(16);
  if (o === 'mov.l@pc,rn' || o === 'mov.w@pc,rn') return `mov${o[3]}${o[4]} ${lit ? lit(target(ins, pc), o[4]) : h(target(ins, pc))},r${n}`;
  if (o === 'mova') return `mova ${h(target(ins, pc))},r0`;
  if (/^(b[tf](\/s)?|bra|bsr)$/.test(o)) return `${o} ${h(target(ins, pc))}`;
  const mm = o.match(/^(mov\.[bwl])(.*)$/);
  if (mm) { const a = mm[2].replace('@dm', `@(${d},r${m})`).replace('@dn', `@(${d},r${n})`).replace('@r0m', `@(r0,r${m})`).replace('@r0n', `@(r0,r${n})`).replace(/@gbr/, `@(${d},gbr)`).replace(/r(m|n)/g, (_, x) => 'r' + (x === 'm' ? m : n)); return `${mm[1]} ${a}`; }
  const fm = o.match(/^fmov(.+)$/); if (fm) return 'fmov ' + fm[1].replace('@r0m', `@(r0,r${m})`).replace('@r0n', `@(r0,r${n})`).replace('fn', 'fr' + n).replace('fm', 'fr' + m).replace(/r(m|n)/g, (_, x) => 'r' + (x === 'm' ? m : n));
  if (o.endsWith('#')) return `${o.slice(0, -1)} #${i},r${n ?? 0}`;
  if (o === 'fipr') return `fipr fv${(n & 3) << 2},fv${n & 12}`; if (o === 'ftrv') return `ftrv xmtrx,fv${n << 2}`; if (o === 'fsca') return `fsca fpul,dr${n << 1}`;
  if (o[0] === 'f' && o !== 'frchg' && o !== 'fschg') return `${o} ${m !== undefined ? `fr${m},` : ''}fr${n}`;
  return `${o}${n !== undefined || m !== undefined ? ' ' : ''}${m !== undefined ? `r${m}` : ''}${n !== undefined ? `${m !== undefined ? ',' : ''}r${n}` : ''}`;
}
