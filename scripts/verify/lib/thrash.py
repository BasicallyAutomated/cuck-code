# The sandbox verify's scripted thrasher (scripts/verify/sandbox.ts, check `watchdog`). It reproduces the A0.1
# livelock on purpose: a cgroup pinned at its memory cap whose tasks keep re-reading their own evicted file pages,
# so reclaim always "makes progress" and the kernel never OOM-kills it. Measured on the build host 2026-11-12: a 128 MiB cap,
# 2 cores, 28 MiB of anonymous memory and four readers over a 140 MiB file hold `full` pressure at ~16%.
#   python thrash.py <cap MiB> <file MiB> <headroom MiB> <readers>
import mmap, os, random, sys

cap_mb, file_mb, headroom_mb, readers = (int(arg) for arg in sys.argv[1:5])
path = '/work/thrash.bin'
if not os.path.exists(path) or os.path.getsize(path) != file_mb << 20:
    with open(path, 'wb') as out:
        chunk = os.urandom(1 << 20)
        for _ in range(file_mb):
            out.write(chunk)
anon = bytearray((cap_mb - headroom_mb) << 20)
for i in range(0, len(anon), 4096):
    anon[i] = 1
view = mmap.mmap(os.open(path, os.O_RDONLY), 0, prot=mmap.PROT_READ)
pages = len(view) // 4096
for _ in range(readers - 1):
    if os.fork() == 0:
        break
print('thrashing', os.getpid(), flush=True)
total = 0
while True:
    total += view[random.randrange(pages) * 4096]
