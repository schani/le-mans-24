# dump.py <dir under build/cross> <step> <addr> <bytes> : memory of the original and the engine side by side (python3 -I)
import os,struct,sys
d,s,a,n=sys.argv[1],sys.argv[2],int(sys.argv[3],16)&0xffffff,int(sys.argv[4],16)
b=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','build','cross',d,'')
o=open(b+'0/%s.ram'%s,'rb').read(); m=open(b+'%s.nat'%s,'rb').read()
for x in range(a,a+n,4):
    p,q=o[x:x+4],m[x:x+4]; P=struct.unpack('<I',p)[0]; Q=struct.unpack('<I',q)[0]
    print('+%03x %08x %-12.6g'%(x-a,P,struct.unpack('<f',p)[0]), '' if p==q else '| %08x %.7g'%(Q,struct.unpack('<f',q)[0]))
