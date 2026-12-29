"""Force the 360p candidate in an integration test, inspect the scaled caption separately."""
import statistics
from subprocess import check_output

def pixels(name,vf):
    return check_output(["ffmpeg","-v","error","-xerror","-i","out/"+name+".mp4","-vf",
                         vf+",format=gray","-f","rawvideo","-"])

ref=pixels("large","crop=1280:720:32:18,scale=640:360")
out=pixels("candidate","null")
assert len(out)==len(ref)==640*360*60
detected=[]
for i in range(60):
    start=i*640*360
    points=[k for k in range(145*640,215*640) if 220<k%640<420 and abs(ref[start+k]-out[start+k])>70]
    if len(points)>400:
        detected.append(i)
        assert abs(statistics.mean(k%640 for k in points)-320)<20
        assert abs(statistics.mean(k//640 for k in points)-180)<10
assert detected==list(range(8,50)),detected
print("PASS forced 640x360 candidate, 60 frames, centered title at 8..49")
