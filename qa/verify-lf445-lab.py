#!/usr/bin/env python3
"""Independent QA registry verifier; no network, Docker, credentials, or candidate execution."""
import hashlib,json,os,re,stat,subprocess,sys
from pathlib import Path
BASE='2c26c118e8b8e8196dbfe043868b63396486bfbb'
ARCHIVE='5c75f196b1ccf9667e555e28c59fe852c340181bc5e7968f868d0ad11198514a'
DEPS=('tests/postgres','supabase/migrations','supabase/scripts','supabase/proposals')
ADDED={
 'tests/postgres/lf445-watchdog-p01.cjs':'c93cbf41b4ea16ea3a775f15d8f05f74a9ba3a73d8aaa134e6c899482ce13607',
 'tests/postgres/proposals/lf445-readonly-arm.PROPOSAL.sql.txt':'d752f980a66a26e8ea20770534dfe9aa367dc203ba9b355f929461e1d24c530a',
 'tests/postgres/proposals/watchdog.PROPOSAL.sql.txt':'1b74af68779c342ffeb87b98e85a5fe16f0cd54c5283c027f3158c1b01f8b924',
}
EXPECTED_RUNTIME={'platform': 'linux/amd64', 'images': [{'ref': 'postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994'}, {'ref': 'postgrest/postgrest@sha256:4173b72e0be29cf15349dc827798c3e464c5f2cc7f9c1697022f9cd1874b4c36', 'amd64Manifest': 'sha256:b487f14ce3f13ff3a856c3583cca614bee8e1d5602a071cf76787ce05c6a5948'}, {'ref': 'curlimages/curl@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6', 'amd64Manifest': 'sha256:88a9abad9d958340e48564f9bdcdaa29916a2984be59314da709f8bbc0eef6f7'}], 'pgCron': {'version': '1.6.4-2.pgdg120+1', 'extensionVersion': '1.6', 'controlSha256': '4f040fceed11594458269d3c0db688fd4164f92bae0455c047323d68a3f71e1b', 'librarySha256': 'ad59baf7e5c0eb682198caf5db80d94e07a6fa0ddc87e4a40552db84aff65ea8', 'url': 'https://apt-archive.postgresql.org/pub/repos/apt/pool/main/p/pg-cron/postgresql-17-cron_1.6.4-2.pgdg120%2B1_amd64.deb', 'size': 104436, 'sha256': 'd224cb6f347feccacaef92ed850913d1aa9f726ff1417e478b68690c31b9d262'}}
def require(ok,message):
 if not ok: raise SystemExit('LF445 QA preflight refused: '+message)
def hexn(x,n): return isinstance(x,str) and re.fullmatch('[a-f0-9]{%d}'%n,x) is not None
def sha(x): return hashlib.sha256(x).hexdigest()
def blob(x): return hashlib.sha1(f'blob {len(x)}\0'.encode()+x).hexdigest()
def no_duplicates(pairs):
 d={}
 for k,v in pairs:
  require(k not in d,'duplicate JSON field');d[k]=v
 return d
def load(path):
 data=Path(path).read_bytes();m=json.loads(data,object_pairs_hook=no_duplicates)
 require(isinstance(m,dict) and set(m)=={'schema','repository','sourceBase','candidateHead','candidateTree','candidateParents','harnessArchiveSha256','dependencies','runtime'},'manifest fields')
 require(m['schema']=='livefloor-lf445-lab-manifest-v1' and m['repository']=='DylanL-Dev/RestoManager','manifest scope')
 require(m['runtime']==EXPECTED_RUNTIME,'runtime pins differ')
 require(m['sourceBase']==BASE and m['candidateParents']==[BASE],'exact source/parent required')
 require(m['harnessArchiveSha256']==ARCHIVE and hexn(m['candidateHead'],40) and hexn(m['candidateTree'],40),'candidate/archive pins missing')
 require(m['candidateHead']!=BASE,'three-file integration commit required')
 require(isinstance(m['dependencies'],list) and len(m['dependencies'])==174,'independent dependency list empty')
 entries={}
 for e in m['dependencies']:
  require(isinstance(e,dict) and set(e)=={'path','mode','blob','sha256'},'dependency fields')
  p=e['path'];require(isinstance(p,str) and any(p.startswith(d+'/') for d in DEPS) and '\\' not in p and not any(x in ('.','..','') for x in p.split('/')) and '\n' not in p and '\r' not in p and '\0' not in p,'unsafe dependency path')
  require(p not in entries and e['mode'] in ('100644','100755') and hexn(e['blob'],40) and hexn(e['sha256'],64),'invalid dependency entry')
  entries[p]=e
 require(all(p in entries and entries[p]['sha256']==h for p,h in ADDED.items()),'P04-R2 exact artifact files missing/changed')
 print('QA_MANIFEST_SHA256='+sha(data));return m,entries

def verify(m,entries,root):
 root=Path(root).resolve()
 env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
 def git(*args):return subprocess.check_output(['git','--no-replace-objects','-c','core.fsmonitor=false','-C',str(root),*args],env=env)
 head=m['candidateHead'];tree=m['candidateTree']
 require(git('rev-parse','--verify','HEAD^{commit}').decode().strip()==head,'HEAD mismatch')
 require(git('rev-parse','--verify','HEAD^{tree}').decode().strip()==tree,'tree mismatch')
 raw=git('cat-file','commit',head)
 require(hashlib.sha1(f'commit {len(raw)}\0'.encode()+raw).hexdigest()==head,'commit object hash mismatch')
 hdr=raw.split(b'\n\n',1)[0].splitlines()
 require([v[5:].decode() for v in hdr if v.startswith(b'tree ')]==[tree],'raw commit tree mismatch')
 require([v[7:].decode() for v in hdr if v.startswith(b'parent ')]==m['candidateParents'],'raw commit parent mismatch')
 require(git('rev-parse','--verify',BASE+'^{commit}').decode().strip()==BASE,'base object missing')
 diff=git('diff','--name-status','-z','--no-renames',BASE,head,'--').split(b'\0');del diff[-1:]
 require(len(diff)==2*len(ADDED) and all(diff[i]==b'A' for i in range(0,len(diff),2)) and {diff[i].decode() for i in range(1,len(diff),2)}==set(ADDED),'unexpected tree delta')
 require(not git('status','--porcelain=v1','--untracked-files=all').strip(),'dirty checkout')
 listed={}
 for row in git('ls-tree','-r','-z',head,'--',*DEPS).split(b'\0'):
  if not row:continue
  left,p=row.split(b'\t',1);mode,kind,oid=left.decode().split(' ');p=p.decode()
  require(kind=='blob' and mode in ('100644','100755') and p not in listed,'nonregular tree dependency');listed[p]=(mode,oid)
 require(set(listed)==set(entries),'independent dependency paths mismatch')
 for p,(mode,oid) in listed.items():require((mode,oid)==(entries[p]['mode'],entries[p]['blob']),'independent dependency mode/blob mismatch: '+p)
 for x in ('tests','supabase'):require(stat.S_ISDIR((root/x).lstat().st_mode),'nonphysical dependency ancestor')
 actual=set()
 def walk(path):
  st=path.lstat();p=path.relative_to(root).as_posix()
  require(not stat.S_ISLNK(st.st_mode),'dependency symlink: '+p)
  if stat.S_ISDIR(st.st_mode):
   for child in path.iterdir():walk(child)
  else:
   require(stat.S_ISREG(st.st_mode),'nonregular dependency: '+p);actual.add(p)
   require(p in entries,'untracked/ignored extra dependency: '+p)
   data=path.read_bytes();require(blob(data)==entries[p]['blob'] and sha(data)==entries[p]['sha256'],'actual dependency bytes mismatch: '+p)
 for d in DEPS:walk(root/d)
 require(actual==set(entries),'missing dependency files')
 print('CANDIDATE_PROOF '+json.dumps({'head':head,'tree':tree,'parents':m['candidateParents'],'entries':len(entries),'harnessArchiveSha256':ARCHIVE},sort_keys=True))

if __name__=='__main__':
 require(len(sys.argv) in (3,4) and sys.argv[1] in ('pins','verify'),'usage')
 manifest,entries=load(sys.argv[2])
 if sys.argv[1]=='pins':
  require(len(sys.argv)==3,'pins usage')
  # The workflow is explicitly authorized at an external reviewed exact QA commit; this logs identity for independent receipt verification.
  require(os.environ.get('GITHUB_REPOSITORY')==manifest['repository'] and os.environ.get('GITHUB_REF')=='refs/heads/qa/lf445-watchdog-lab-p04r2-20261231' and os.environ.get('GITHUB_EVENT_NAME')=='push' and os.environ.get('GITHUB_RUN_ATTEMPT')=='1' and hexn(os.environ.get('GITHUB_SHA'),40),'wrong workflow context')
  print('QA_REGISTRY_COMMIT='+os.environ['GITHUB_SHA'])
  with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf8') as f:f.write('head='+manifest['candidateHead']+'\ntree='+manifest['candidateTree']+'\n')
 else:
  require(len(sys.argv)==4,'verify usage');verify(manifest,entries,sys.argv[3])
