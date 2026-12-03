import numpy as np, wave, sys
sr=48000; T=float(sys.argv[1]) if len(sys.argv)>1 else 28.0; n=int(sr*T); t=np.arange(n)/sr
beat=60/100; out=np.zeros(n); rng=np.random.default_rng(3)
def env(L,d): return np.exp(-np.arange(L)/sr/d)
def add(i,sig):
    L=min(len(sig),n-i); out[i:i+L]+=sig[:L]
for k in np.arange(0,T,beat):
    L=int(.35*sr); x=np.arange(L)/sr; f=50+70*np.exp(-x/0.03); add(int(k*sr),0.9*np.sin(2*np.pi*np.cumsum(f)/sr)*env(L,.12))
for k in np.arange(beat,T,2*beat):
    L=int(.2*sr); add(int(k*sr),0.35*rng.standard_normal(L)*env(L,.05))
for k in np.arange(beat/2,T,beat/2):
    L=int(.05*sr); h=np.diff(np.concatenate([[0],rng.standard_normal(L)])); add(int(k*sr),0.12*h*env(L,.012))
notes=[41.2,32.7,36.7,55.0]; bar=4*beat
for k in np.arange(0,T,beat/2):
    L=int(beat/2*sr*0.9); x=np.arange(L)/sr; f=notes[int(k//bar)%4]
    add(int(k*sr),0.22*(np.sign(np.sin(2*np.pi*f*x))*0.5+np.sin(2*np.pi*f*x))*env(L,.25))
for bi,k in enumerate(np.arange(0,T,bar)):
    L=int(bar*sr); x=np.arange(L)/sr; f=notes[bi%4]*4
    add(int(k*sr),0.05*sum(np.sin(2*np.pi*f*m*x+m)/m for m in (1,1.5,2))*np.minimum(1,x/0.3)*np.minimum(1,(L/sr-x)/0.3))
out*=np.minimum(1,t/0.4)*np.minimum(1,(T-t)/1.2)
out=np.convolve(out,np.ones(4)/4,'same'); out=out/np.max(np.abs(out))*0.9
w=wave.open('music.wav','wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes((out*32767).astype(np.int16).tobytes()); w.close()
