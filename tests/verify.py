"""Independent checks for browser downloads, using FFmpeg and the standard library."""
import array
import json
import statistics
import subprocess
from pathlib import Path

def run(*args):
    return subprocess.check_output(args)

def media_path(name):
    return "out/"+(name if name.lower().endswith(".mov") else name+".mp4")

def probe(name,track="v"):
    return json.loads(run("ffprobe","-v","error","-select_streams",track,
        "-show_streams","-show_packets","-show_data_hash","sha256","-show_entries",
        "stream=width,height,start_time,duration,nb_frames,codec_name,profile,channels,sample_rate:packet=pts_time,duration_time,data_hash",
        "-of","json",media_path(name)))

def packets(name,track="v"):
    return sorted(probe(name,track)["packets"],key=lambda p:float(p["pts_time"]))

def raw(name,*args):
    return run("ffmpeg","-v","error","-xerror","-i",media_path(name),*args,"-")

def samples(name):
    return array.array("f",raw(name,"-map","0:a","-f","f32le"))

def markers(data):
    idx=[]
    for i,v in enumerate(data):
        if abs(v)>0.12 and (not idx or i-idx[-1]>4800):
            idx.append(i)
    assert len(idx)==4, idx
    return idx

def rms(data):
    return (sum(x*x for x in data)/len(data))**0.5

def hash_list(name,track="v"):
    return [p["data_hash"] for p in packets(name,track)]

original=samples("audio")
ratio=rms(samples("half"))/rms(original)
assert .48<ratio<.52,ratio
assert hash_list("audio")==hash_list("half")==hash_list("fits")
assert hash_list("limited","a")==hash_list("audio","a")[1:]
assert not probe("silent","a")["streams"]
print(f"PASS 240/240 video copied, 50% RMS ratio {ratio:.6f}, AAC copy, mute")
def container(path):
    meta=json.loads(run("ffprobe","-v","error","-show_entries",
        "format_tags=major_brand:stream=codec_name","-of","json",path))
    assert [s["codec_name"] for s in meta["streams"]]==["h264","aac"]
    return meta["format"]["tags"]["major_brand"].strip()

assert container("out/mov-source.MOV")=="qt"
for name in ["mov-copy","mov-smart"]:
    assert container("out/"+name+".mp4") in ("isom","mp41","mp42")
assert hash_list("mov-copy")==hash_list("mov-source.MOV")==hash_list("audio")
mov_aac=[p["data_hash"] for p in packets("mov-source.MOV","a") if float(p["pts_time"])>=0]
assert len(mov_aac)==375 and hash_list("mov-copy","a")==mov_aac
gain=rms(samples("mov-smart"))/rms(samples("sync"))
assert .48<gain<.52,gain
print(f"PASS QuickTime to MP4, all 240 video and 375 in-range AAC packets copied, trim gain {gain:.6f}")
for name,start in [("half",0),("sync",5),("edited",5),("limited",0),("mov-copy",0),("mov-smart",5)]:
    err=[round((x-y+1600*start)/48,4) for x,y in zip(markers(samples(name)),markers(original))]
    assert max(map(abs,err))<2,err
    durations=[float(probe(name,track)["streams"][0]["duration"]) for track in ("v","a")]
    assert abs(durations[0]-durations[1])<0.0001,durations
    print(name,"marker errors (ms)",err,"durations",durations)

# Each PCM channel has different markers. Check the AAC timeline even when
# the decoded final AAC block contains samples beyond its presentation time.
for name,src,codec,channels,first,last,gain in [
    ("pcm-full","mov-pcm.mov","pcm_s16le",2,0,239,1),
    ("pcm-smart","mov-pcm.mov","pcm_s16le",2,5,205,.5),
    ("pcm-be","mov-be.mov","pcm_s16be",1,0,239,1),
]:
    assert probe(src,"a")["streams"][0]["codec_name"]==codec
    assert container("out/"+name+".mp4") in ("isom","mp41","mp42")
    audio=probe(name,"a")
    stream=audio["streams"][0]
    assert (stream["profile"],stream["channels"],int(stream["sample_rate"]))==("LC",channels,48000)
    duration=(last-first+1)/30
    for s in (stream,probe(name)["streams"][0]):
        assert abs(float(s["start_time"]))<.00001 and abs(float(s["duration"])-duration)<.000025
    tail=audio["packets"][-1]
    assert abs(float(tail["pts_time"])+float(tail["duration_time"])-duration)<.000025
    if first==0:
        assert hash_list(name)==hash_list(src)
    ref=samples(src)[first*1600*channels:(last+1)*1600*channels]
    result=samples(name)[:len(ref)]
    assert len(result)==len(ref)
    for channel in range(channels):
        x,y=ref[channel::channels],result[channel::channels]
        ratio=rms(y)/rms(x)
        err=[round((b-a)/48,4) for a,b in zip(markers(x),markers(y))]
        assert abs(ratio-gain)<.03,(name,ratio)
        assert max(map(abs,err))<2,(name,err)
        print(name,"channel",channel,"gain",round(ratio,5),"marker errors (ms)",err)
assert not probe("pcm-mute","a")["streams"]
assert hash_list("pcm-mute")==hash_list("mov-pcm.mov")[30:60]
print("PASS PCM to AAC-LC, mono/stereo, copy, trim, gain, end time and mute")

source=packets("vfr")[90:140]
variable=packets("variable")
assert len(variable)==50
for a,b in zip(source,variable):
    assert a["data_hash"]==b["data_hash"]
    assert abs(float(a["pts_time"])-float(source[0]["pts_time"])-float(b["pts_time"]))<0.00002
print("PASS VFR timestamps and 50/50 packet hashes")

for name,w,h,n in [("edited",480,270,201),("portrait",320,480,10),("bcut",640,360,79),
                   ("limited",640,360,240),("vmaf",1280,720,15)]:
    s=probe(name)["streams"][0]
    if name=="vmaf":
        q=json.loads(Path("out/vmaf.json").read_text())
        assert len(q["comparisons"][-1]["rows"])==3
        w,h=q["w"],q["h"]
    assert (s["width"],s["height"],int(s["nb_frames"]))==(w,h,n),s
    raw(name,"-map","0:v","-f","null")
assert hash_list("bcut")[25:55]==hash_list("bframes")[30:60]
print("PASS dimensions, decode, B-frame copy")

def gray(name,filters):
    return raw(name,"-map","0:v","-vf",filters+",format=gray","-fps_mode","passthrough","-f","rawvideo")
# Compare the rotated/cropped first picture against a separate FFmpeg render.
ref=gray("rotate","select=eq(n\\,30),crop=320:480:0:0")
first=gray("portrait","select=eq(n\\,0)")
mae=statistics.mean(abs(a-b) for a,b in zip(first,ref,strict=True))
assert mae<12,mae
print(f"PASS portrait crop MAE {mae:.2f}")
# Check the MP4s produced by touch events, independently of the preview canvas.
assert hash_list("mobile-copy")==hash_list("rotate")[30:60]
assert gray("mobile-copy","select=eq(n\\,0)")==gray("rotate","select=eq(n\\,30)")
mobile=probe("mobile-edit")["streams"][0]
assert (mobile["width"],mobile["height"],int(mobile["nb_frames"]))==(480,280,30)
gain=rms(samples("mobile-edit")[:48000])/rms(original[:48000])
assert .47<gain<.53,gain
ref=gray("audio","trim=end_frame=30,crop=480:280:90:50")
result=gray("mobile-edit","null")
area=480*280
assert len(ref)==len(result)==30*area
mae=statistics.mean(abs(x-y) for x,y in zip(ref[:area],result[:area]))
assert mae<12,mae
changes=[]
for i in range(30):
    region=[i*area+row*480+180 for row in range(198,250)]
    if sum(abs(ref[k]-result[k])>50 for r in region for k in range(r,r+120))>180:
        changes.append(i)
assert changes==list(range(15,24)),changes
print(f"PASS mobile portrait copy, touch crop MAE {mae:.2f}, volume {gain:.4f}, captions 15..23")
# The UI test drags each corner and moves the box before export. The first frame has no caption.
ref=gray("audio","select=eq(n\\,5),crop=480:270:80:64")
first=gray("edited","select=eq(n\\,0)")
assert len(first)==len(ref)==480*270
mae=statistics.mean(abs(a-b) for a,b in zip(first,ref,strict=True))
assert mae<12,mae
print(f"PASS four-corner crop MAE {mae:.2f}")
# Isolate the white caption against the independently cropped source.
ref=gray("audio","trim=start_frame=5:end_frame=206,crop=480:270:80:64,crop=160:80:160:94")
edited=gray("edited","crop=160:80:160:94")
assert len(ref)==len(edited)==201*160*80
visible=[]
for i in range(201):
    start=i*160*80
    # Include the dark outline on bright regions as well as the white fill.
    points=[k for k in range(160*80) if abs(edited[start+k]-ref[start+k])>45]
    if len(points)>150:
        visible.append(i+5)
        assert abs(statistics.mean(k%160 for k in points)-80)<22
        assert abs(statistics.mean(k//160 for k in points)-40)<15
assert visible==list(range(20,46)),visible
print("PASS caption center and inclusive visibility 20..45")
# The first caption uses a Japanese serif face, the second Times New Roman.
# Compare each region against a clean source and two previews of the same frame.
assert hash_list("multi")[:15]==hash_list("audio")[30:45]
assert hash_list("multi")[90:]==hash_list("audio")[120:150]
for top,first,last in [(96,45,74),(222,60,104)]:
    area=320*60
    crop=f"crop=320:60:160:{top}"
    clean=gray("audio","trim=start_frame=30:end_frame=150,"+crop)
    movie=gray("multi",crop)
    assert len(clean)==len(movie)==120*area
    shown=[]
    for i in range(120):
        k=i*area
        if sum(abs(a-b)>50 for a,b in zip(clean[k:k+area],movie[k:k+area]))>160:
            shown.append(i+30)
    assert shown==list(range(first,last+1)),shown
    def preview(which):
        return run("ffmpeg","-v","error","-i",f"out/multi-{which}.png","-vf",crop+",format=gray","-f","rawvideo","-")
    selected,default=preview("selected"),preview("default")
    changed=[i for i in range(area) if abs(selected[i]-default[i])>60]
    assert len(changed)>250,len(changed)
    def error(img):
        return statistics.mean(abs(movie[35*area+i]-img[i]) for i in changed)
    actual,baseline=error(selected),error(default)
    assert actual<baseline/2,(actual,baseline)
    print(f"PASS captions {first}..{last}, selected font MAE {actual:.2f}, default {baseline:.2f}")

scaled=json.loads(Path("out/scaled.json").read_text())
chosen=scaled["comparisons"][-1]["picked"]
s=probe("scaled")["streams"][0]
assert int(s["nb_frames"])==60
assert (s["width"],s["height"])==(chosen["w"],chosen["h"])
assert s["width"]*9==s["height"]*16
assert scaled["measured"][0]>150000
raw("scaled","-map","0:v","-f","null")
for name,cap in [("limited",650000),("vmaf",120000),("scaled",150000),("fits",10000000)]:
    size=Path(f"out/{name}.mp4").stat().st_size
    assert size<=cap and size==json.loads(Path(f"out/{name}.json").read_text())["measured"][-1]
    print("PASS",name,size,"bytes <=",cap)
