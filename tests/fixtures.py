"""Create local, synthetic test inputs. Only writes into out/."""
from pathlib import Path
from subprocess import run

Path("out").mkdir(exist_ok=True)
def make(name,*args,ext="mp4"):
    run(["ffmpeg","-nostdin","-loglevel","error","-y",*args,f"out/{name}.{ext}"],check=True)
frames=["-i","tests/media/frames.mp4"]
make("audio",*frames,"-f","lavfi","-i",
     "aevalsrc=0.4*sin(2*PI*880*t)*between(mod(t+0.1\\,2)\\,0.4\\,0.48):s=48000:d=8",
     "-c:v","copy","-c:a","aac","-b:a","128k")
mov_input=["-i","out/audio.mp4"]
make("mov-source",*mov_input,"-c","copy",ext="MOV")
# Independent stereo markers, 150 ms apart, reveal swapped channels and sample timing errors.
left="0.4*sin(2*PI*880*t)*between(mod(t+0.1\\,2)\\,0.4\\,0.48)"
right="0.4*sin(2*PI*660*t)*between(mod(t+0.1\\,2)\\,0.55\\,0.63)"
def pcm(name,codec,signal,ext="mov"):
    make(name,*frames,"-f","lavfi","-i",f"aevalsrc={signal}:s=48000:d=8",
         "-c:v","copy","-c:a",codec,ext=ext)
pcm("mov-pcm","pcm_s16le",left+"|"+right)
pcm("mov-be","pcm_s16be",left)
pcm("mov-pcm24","pcm_s24le",left)
pcm("mp4-pcm","pcm_s16le",left,"mp4")
make("mov-silent",*mov_input,"-t","0.5","-c:v","copy","-an",ext="mov")
make("mov-other",*mov_input,"-t","0.5","-c:v","mpeg4","-c:a","copy",ext="mov")
make("bframes",*frames,"-c:v","libx264","-bf","3","-g","30","-sc_threshold","0")
make("vfr",*frames,"-vf","select='lt(n,100)+gte(n,100)*not(mod(n,2))'",
     "-fps_mode","vfr","-enc_time_base","1:30","-c:v","libx264","-bf","0","-g","30","-sc_threshold","0")
make("rotate","-display_rotation","90",*frames,"-c","copy")
make("unsupported",*frames,"-frames:v","2","-c:v","mpeg4")
make("incompatible",*frames,"-frames:v","90","-c:v","libx264","-g","30","-bf","0","-x264-params","sps-id=1")
make("hd",*frames,"-frames:v","15","-vf","scale=1280:720:out_color_matrix=bt709","-colorspace","bt709",
     "-color_primaries","bt709","-color_trc","bt709","-c:v","libx264","-bf","0","-crf","14")
make("large","-f","lavfi","-i","testsrc2=size=1344x756:rate=30:duration=2",
     "-pix_fmt","yuv420p","-c:v","libx264","-bf","0","-crf","14")
make("long","-stream_loop","29",*frames,"-c","copy")
