"""Verify the supplied 640x360 test clip or a trim without crop/overlays.
Python standard library plus ffmpeg and ffprobe on PATH. No network access needed.
"""
import argparse
import json
from fractions import Fraction
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / 'tests/media/frames.mp4'

def check(ok, message):
    if not ok:
        raise ValueError(message)

def capture(args):
    return subprocess.check_output([str(x) for x in args])

def generate(target):
    # Eight white/black blocks at the top encode the display number, MSB first.
    filters = ['drawbox=x=0:y=0:w=640:h=64:color=black:t=fill']
    for index in range(8):
        bit = 1 << (7-index)
        filters.append(f"drawbox=x={16+32*index}:y=16:w=28:h=28:c=white:t=fill:enable='mod(floor(n/{bit}),2)'")
    filters.append("drawtext=text='FRAME %{n}':x=356:y=13:fontsize=32:fontcolor=white")
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-n','-f','lavfi','-i',
        'testsrc2=size=640x360:rate=30','-vf',','.join(filters),'-frames:v','240','-an',
        '-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','21','-threads','1',
        '-g','30','-keyint_min','30','-sc_threshold','0','-bf','0','-x264-params','open-gop=0',
        '-video_track_timescale','90000','-movflags','+faststart',str(target)],check=True)

def inspect(path, ignore):
    common = ['-v','error','-ignore_editlist',str(int(ignore)),'-i',path.resolve()]
    data=json.loads(capture(['ffprobe',*common,'-select_streams','v','-show_streams','-show_packets',
          '-show_data_hash','sha256','-show_entries',
          'stream=codec_name,width,height,time_base:packet=pts,flags,data_hash','-of','json']))
    check(len(data.get('streams',[]))==1,'Expected one video track')
    stream=data['streams'][0]
    check((stream['codec_name'],stream['width'],stream['height'])==('h264',640,360),'Unexpected format or dimensions')
    packets=sorted(data['packets'],key=lambda x:int(x['pts']))
    check(len(packets)<=240,'Too many samples')
    strip=capture(['ffmpeg','-nostdin','-xerror',*common,'-map','0:v:0','-vf','crop=256:28:16:16,format=gray',
        '-fps_mode','passthrough','-frames:v','241','-f','rawvideo','-'])
    plane=256*28
    check(len(strip)==len(packets)*plane,'Decoded frame count differs from video sample count')
    ids=[]
    for k in range(len(packets)):
        value=0
        for cell in range(8):
            base=k*plane+14*256+cell*32+14
            average=sum(strip[base-4:base+4])/8
            check(average<80 or average>175, f'Unreadable marker at sample {k}')
            value=value*2+int(average>127)
        ids.append(value)
    scale=Fraction(stream['time_base'])
    for k,p in enumerate(packets):
        dt=(int(p['pts'])-int(packets[0]['pts']))*scale
        check(abs(dt-Fraction(k,30))<=scale, f'PTS mismatch at sample {k}')
    return ids,packets

def verify(path,first,last,copy_range=None,partial=False,source=INPUT):
    check(0<=first<=last<240,'Bad range')
    expected=list(range(first,last+1))
    ids,packets=inspect(path,False)
    check(ids==expected, f'Unexpected visible frames {ids[:5]} ... {ids[-5:]} ({len(ids)} frames)')
    raw_ids,raw_packets=inspect(path,True)
    check(raw_ids==expected,'Frames outside selection, or wrong order when ignoring the edit list')
    check([p['data_hash'] for p in packets]==[p['data_hash'] for p in raw_packets],'Sample payload mismatch')
    if copy_range:
        start,end=copy_range
        check(first<=start<=end<=last,'Copy interval must lie inside trim')
        ref_ids,ref=inspect(source,False)
        check(ref_ids==list(range(240)),'Unexpected source file')
        equal={n for n,p in zip(ids,packets) if p['data_hash']==ref[n]['data_hash']}
        check(set(range(start,end+1))<=equal,'Expected compressed samples were changed')
        if partial:
            check(first not in equal,'First non-IDR sample must have been re-encoded')
            check('K' in packets[0]['flags'],'Output needs an independently decodable first sample')
        print(f'Compressed video payload matches for {len(equal)} of {len(expected)} samples')
    if first==0 and last==239 and path.resolve()==source.resolve():
        check([i for i,p in enumerate(packets) if 'K' in p['flags']]==list(range(0,240,30)),'Unexpected keyframes')
    print(f'PASS {first}..{last} inclusive, {len(ids)} frames, relative PTS and edit-list check')

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('file',type=Path,nargs='?',default=INPUT)
    ap.add_argument('first',type=int,nargs='?',default=0)
    ap.add_argument('last',type=int,nargs='?',default=239)
    ap.add_argument('--copy',nargs=2,type=int,metavar=('START','END'))
    ap.add_argument('--partial',action='store_true')
    ap.add_argument('--generate',action='store_true',help='Create a fresh fixture, refusing to overwrite')
    args=ap.parse_args()
    if args.partial and not args.copy:ap.error('--partial requires --copy')
    if args.generate:generate(args.file)
    verify(args.file,args.first,args.last,args.copy,args.partial,source=args.file if args.generate else INPUT)
