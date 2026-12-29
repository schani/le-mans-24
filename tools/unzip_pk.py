import struct,sys,zlib,os,collections
d=open(sys.argv[1],'rb').read(); out=sys.argv[2]
o=0; ents=[]
while d[o:o+4]==b'PK\1\2':
    vm,vn,fl,me,ti,da,crc,cs,us,nl,xl,cl,dn,ia,ea,lo=struct.unpack('<HHHHHHIIIHHHHHII',d[o+4:o+46])
    name=d[o+46:o+46+nl].decode('latin1'); ents.append((name,me,crc,cs,us,lo)); o+=46+nl+xl+cl
print('end of cdir',hex(o),d[o:o+32].hex(),len(ents))
for e in ents[:12]: print(e, d[e[5]:e[5]+4])
bad=0; c=collections.Counter(); s=collections.Counter()
for (name,me,crc,cs,us,lo) in ents:
    if name.endswith('/'): continue
    raw=None
    for base in (0,o):
        p=base+lo
        for hdr in (0,30):
            q=p
            if d[q:q+4]==b'PK\3\4':
                nl,xl=struct.unpack('<HH',d[q+26:q+30]); q+=30+nl+xl
            try: r=zlib.decompress(d[q:q+cs],-15) if me==8 else d[q:q+cs]
            except Exception: continue
            if zlib.crc32(r)==crc: raw=r;break
        if raw is not None: break
    if raw is None: bad+=1; continue
    p=os.path.join(out,name.replace('\\','/')); os.makedirs(os.path.dirname(p),exist_ok=True); open(p,'wb').write(raw)
    e=name.rsplit('.',1)[-1].lower(); c[e]+=1; s[e]+=us
print('bad',bad)
for e,k in c.most_common(): print(e,k,s[e])
