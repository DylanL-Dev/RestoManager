'use strict';
// Déclencheur de missions Claude — exécute réellement les scripts du workflow avec un faux `gh`
// (aucun appel réseau, aucun secret, aucune mission déclenchée).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const WF=path.join(root,'.github/workflows/claude-trigger.yml');
const yml=fs.readFileSync(WF,'utf8');
const lines=yml.split('\n');

// ---- extraction des scripts d'étapes et des constantes du workflow -------------------------
function stepScript(name){
 const i=lines.findIndex(l=>l.trim()===`- name: ${name}` || l.trim().startsWith(`- name: ${name}`));
 assert.ok(i>=0,'étape introuvable : '+name);
 const r=lines.findIndex((l,k)=>k>i&&/^\s+run: \|\s*$/.test(l));assert.ok(r>i);
 const out=[];for(let k=r+1;k<lines.length;k++){const l=lines[k];if(l.trim()===''){out.push('');continue}if(!l.startsWith('          '))break;out.push(l.slice(10))}
 return out.join('\n');
}
function topEnv(){
 const s=lines.findIndex(l=>l==='env:');const e={};
 for(let k=s+1;k<lines.length&&lines[k].startsWith('  ');k++){const m=lines[k].match(/^  ([A-Z0-9_]+): "?(.*?)"?$/);if(m)e[m[1]]=m[2]}
 return e;
}
const WFENV=topEnv();
const HIST=stepScript('Historique (doublons, 429, session active)');
const MISSION_CHECK=stepScript('Contrôle de la mission');

// ---- faux gh + fixtures -------------------------------------------------------------------
const NOW=Math.floor(Date.now()/1000);
const iso=ageSec=>new Date((NOW-ageSec)*1000).toISOString().replace(/\.\d+Z$/,'Z');
const H=3600,D=86400;
const FIRE=(h='aaaaaaaaaaaa')=>`${WFENV.FIRE_JOB_PREFIX} ${h}`;
const step=(name,conclusion,status='completed')=>({name,conclusion,status});
const setup=[step('Set up job','success')];
const kinds={
 confirmed:h=>({name:FIRE(h),conclusion:'success',steps:[...setup,step(WFENV.CALL_STEP,'success'),step(WFENV.CONFIRMED_STEP,'success'),step(WFENV.QUOTA_STEP,'skipped'),step(WFENV.REFUSED_STEP,'skipped')]}),
 quota:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,step(WFENV.CALL_STEP,'success'),step(WFENV.CONFIRMED_STEP,'skipped'),step(WFENV.QUOTA_STEP,'failure')]}),
 refused:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,step(WFENV.CALL_STEP,'success'),step(WFENV.CONFIRMED_STEP,'skipped'),step(WFENV.REFUSED_STEP,'failure')]}),
 // état indéterminé : l'appel a commencé et aucune étape de résultat définitif n'a tourné
 timeoutAfterCall:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,step(WFENV.CALL_STEP,'success'),step(WFENV.CONFIRMED_STEP,'skipped'),step(WFENV.QUOTA_STEP,'skipped'),step(WFENV.REFUSED_STEP,'skipped'),step("État indéterminé (vérification d'Alfred requise)",'failure')]}),
 cancelledDuringCall:h=>({name:FIRE(h),conclusion:'cancelled',steps:[...setup,step(WFENV.CALL_STEP,'cancelled')]}),
 failedDuringCall:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,step(WFENV.CALL_STEP,'failure')]}),
 runnerLost:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,{name:WFENV.CALL_STEP,conclusion:null,status:'in_progress'}]}),
 // aucun appel : le job a été annulé ou a échoué avant l'appel
 cancelledBeforeCall:h=>({name:FIRE(h),conclusion:'cancelled',steps:[...setup]}),
 configFailure:h=>({name:FIRE(h),conclusion:'failure',steps:[...setup,step('Vérification de la configuration','failure'),step(WFENV.CALL_STEP,'skipped')]}),
 guardFailed:()=>({name:`${WFENV.FIRE_JOB_PREFIX} `,conclusion:'skipped',steps:[]}),
};
const run=(id,title,age,kind,hash)=>({id,title:`Claude · ${title}`,age,conclusion:kind==='guardFailed'?'failure':(kind==='confirmed'?'success':'failure'),job:kinds[kind](hash)});
const skippedRun=(id,age)=>({id,title:'Claude · RM-SKIP',age,conclusion:'skipped',job:null});

function execHistory(runs,{previous='AUCUNE',missionId='RM-NEW',hash12='ffffffffffff',total=null,omit=0}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig-'));
 const bin=path.join(dir,'bin');fs.mkdirSync(bin);
 const sorted=[...runs].sort((a,b)=>a.age-b.age);                       // plus récent d'abord, comme l'API
 const served=sorted.slice(0,sorted.length-omit);
 const totalCount=total??runs.length+1;                                  // +1 : l'exécution courante
 const cur={id:999999,display_title:`Claude · ${missionId}`,created_at:iso(5),conclusion:null};
 const all=[cur,...served.map(r=>({id:r.id,display_title:r.title,created_at:iso(r.age),conclusion:r.conclusion}))];
 for(let p=1,i=0;i<all.length||p===1;p++,i+=100)fs.writeFileSync(path.join(dir,`runs-${p}.json`),JSON.stringify({total_count:totalCount,workflow_runs:all.slice(i,i+100)}));
 for(const r of runs)if(r.job)fs.writeFileSync(path.join(dir,`jobs-${r.id}.json`),JSON.stringify({jobs:[{name:'Contrôles avant secret',conclusion:'success',steps:[]},r.job]}));
 fs.writeFileSync(path.join(bin,'gh'),`#!/usr/bin/env bash
url="\${@: -1}"; echo "$url" >> "$FIX/calls.log"
case "$url" in
 *"/runs?per_page=100&page="*) n="\${url##*page=}"; f="$FIX/runs-$n.json"; if [[ -f "$f" ]]; then cat "$f"; else echo '{"total_count":0,"workflow_runs":[]}'; fi;;
 *"/actions/runs/"*"/jobs"*) id="\${url#*actions/runs/}"; id="\${id%%/*}"; f="$FIX/jobs-$id.json"; if [[ -f "$f" ]]; then cat "$f"; else echo '{"jobs":[]}'; fi;;
 *) echo "appel inattendu: $url" >&2; exit 9;;
esac
`,{mode:0o755});
 const env={PATH:`${bin}:${process.env.PATH}`,HOME:dir,FIX:dir,GH_TOKEN:'x',GITHUB_REPOSITORY:'DylanL-Dev/RestoManager',GITHUB_RUN_ID:'999999',
  ...WFENV,MISSION_ID:missionId,PREVIOUS_DONE:previous,HASH12:hash12};
 const r=spawnSync('bash',['-c',HIST],{env,encoding:'utf8'});
 const calls=fs.existsSync(path.join(dir,'calls.log'))?fs.readFileSync(path.join(dir,'calls.log'),'utf8').trim().split('\n'):[];
 fs.rmSync(dir,{recursive:true,force:true});
 return {status:r.status,out:(r.stdout||'')+(r.stderr||''),calls};
}
const ok=r=>assert.equal(r.status,0,r.out), ko=(r,re)=>{assert.notEqual(r.status,0,'aurait dû échouer : '+r.out);if(re)assert.match(r.out,re,r.out)};

// ---- verrou : état indéterminé ------------------------------------------------------------
test('aucune exécution : AUCUNE requis',()=>{ok(execHistory([]));ko(execHistory([],{previous:'RM-X'}),/verrou actif/)});

test('appel confirmé : verrou jusqu\'à confirmation explicite de la fin de la mission',()=>{
 const r=[run(1,'RM-A',2*H,'confirmed','a1a1a1a1a1a1')];
 ko(execHistory(r),/verrou actif.*RM-A/);
 ko(execHistory(r,{previous:'VERIFIE-RM-A'}),/verrou actif/);   // VERIFIE- ne vaut que pour un état indéterminé
 ok(execHistory(r,{previous:'RM-A'}));
});

for(const kind of ['timeoutAfterCall','cancelledDuringCall','failedDuringCall','runnerLost']){
 test(`état indéterminé (${kind}) : toute nouvelle mission bloquée jusqu'à vérification explicite`,()=>{
  const r=[run(1,'RM-A',3*D,kind,'a1a1a1a1a1a1')];            // ancien (> 24 h) : le verrou ne expire jamais
  ko(execHistory(r),/INDÉTERMINÉ.*RM-A/);
  ko(execHistory(r,{previous:'RM-A'}),/INDÉTERMINÉ/);          // « mission terminée » ne vaut pas vérification
  ko(execHistory(r,{previous:'AUCUNE'}),/INDÉTERMINÉ/);
  ok(execHistory(r,{previous:'VERIFIE-RM-A'}));
 });
}

test('refus définitifs et appels jamais commencés : aucun verrou',()=>{
 for(const kind of ['refused','cancelledBeforeCall','configFailure','guardFailed']){
  ok(execHistory([run(1,'RM-A',3*D,kind,'a1a1a1a1a1a1')]));
 }
 ok(execHistory([run(1,'RM-A',3*D,'quota','a1a1a1a1a1a1')]));          // 429 de plus de 24 h
 ko(execHistory([run(1,'RM-A',2*H,'quota','a1a1a1a1a1a1')]),/429/);
});

test('un refus définitif postérieur ne lève pas un verrou indéterminé antérieur',()=>{
 const r=[run(1,'RM-A',4*D,'timeoutAfterCall','a1a1a1a1a1a1'),run(2,'RM-B',3*D,'refused','b2b2b2b2b2b2')];
 ko(execHistory(r),/INDÉTERMINÉ.*RM-A/);ok(execHistory(r,{previous:'VERIFIE-RM-A'}));
});

test('le verrou vise le dernier appel dont la session peut exister',()=>{
 const r=[run(1,'RM-A',5*D,'timeoutAfterCall','a1a1a1a1a1a1'),run(2,'RM-B',4*D,'confirmed','b2b2b2b2b2b2'),run(3,'RM-C',3*D,'timeoutAfterCall','c3c3c3c3c3c3')];
 ko(execHistory(r,{previous:'RM-B'}),/INDÉTERMINÉ.*RM-C/);ok(execHistory(r,{previous:'VERIFIE-RM-C'}));
});

test('doublons : même empreinte ou même identifiant refusés, y compris après un état indéterminé',()=>{
 const r=[run(1,'RM-A',3*D,'timeoutAfterCall','a1a1a1a1a1a1')];
 ko(execHistory(r,{previous:'VERIFIE-RM-A',hash12:'a1a1a1a1a1a1'}),/identique/);
 ko(execHistory(r,{previous:'VERIFIE-RM-A',missionId:'RM-A'}),/déjà utilisé/);
});

test('quatre appels en 24 h ne bloquent pas une nouvelle mission si le dernier verrou est levé',()=>{
 const r=[1,2,3,4].map(i=>run(i,'RM-'+i,i*H,'confirmed',String(i).repeat(12)));
 ko(execHistory(r,{previous:'RM-2'}),/verrou actif/);
 ok(execHistory(r,{previous:'RM-1'}));
});

test('refuse previous_mission_done mal formé',()=>{
 ko(execHistory([],{previous:'verifie-rm-a'}),/invalide/);ko(execHistory([],{previous:''}),/invalide/);
});

// ---- pagination : la limite des 100 dernières exécutions ne doit pas masquer un verrou -----
test('pagination : un verrou situé au-delà de la page 1 est retrouvé',()=>{
 const runs=[run(1,'RM-OLD',60*D,'timeoutAfterCall','0ld0ld0ld0ld')];
 for(let i=0;i<249;i++)runs.push(skippedRun(100+i,(i+1)*H));      // 249 exécutions récentes sans appel
 const r=execHistory(runs);
 ko(r,/INDÉTERMINÉ.*RM-OLD/);
 assert.ok(r.calls.some(c=>/page=2$/.test(c))&&r.calls.some(c=>/page=3$/.test(c)),'pages 2 et 3 non lues : '+r.calls.join('\n'));
 ok(execHistory(runs,{previous:'VERIFIE-RM-OLD'}));
 assert.ok(!r.calls.some(c=>/[?&]event=/.test(c)),'filtre event= interdit (plafonné à 1 000)');
 assert.ok(r.calls.filter(c=>/\/jobs/.test(c)).every(c=>/\/runs\/1\/jobs/.test(c)),'seules les exécutions non « skipped » sont détaillées');
});
test('pagination : exactement 100 exécutions déclenche la lecture de la page suivante',()=>{
 const runs=[];for(let i=0;i<99;i++)runs.push(skippedRun(100+i,(i+1)*H));
 const r=execHistory(runs);ok(r);assert.ok(r.calls.some(c=>/page=2$/.test(c)),r.calls.join('\n'));
});
test('pagination : historique incomplet (total_count supérieur aux pages lues) → refus',()=>{
 const runs=[run(1,'RM-OLD',60*D,'confirmed','0ld0ld0ld0ld')];for(let i=0;i<150;i++)runs.push(skippedRun(100+i,(i+1)*H));
 ko(execHistory(runs,{previous:'RM-OLD',omit:1}),/incomplet/);   // la plus ancienne n'est pas servie
});
test('pagination : total_count illisible → refus',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig2-'));const bin=path.join(dir,'bin');fs.mkdirSync(bin);
 fs.writeFileSync(path.join(bin,'gh'),'#!/usr/bin/env bash\necho \'{"workflow_runs":[]}\'\n',{mode:0o755});
 const r=spawnSync('bash',['-c',HIST],{env:{PATH:`${bin}:${process.env.PATH}`,GH_TOKEN:'x',GITHUB_REPOSITORY:'x/y',GITHUB_RUN_ID:'1',...WFENV,MISSION_ID:'RM-N',PREVIOUS_DONE:'AUCUNE',HASH12:'f'.repeat(12)},encoding:'utf8'});
 assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/total_count|illisible/);fs.rmSync(dir,{recursive:true,force:true});
});

// ---- journaux publics --------------------------------------------------------------------
// La mission est lue dans le fichier d'événement (jamais via env:, affiché dans les journaux).
function eventFile(dir,mission,missionId='RM-T-1'){
 const f=path.join(dir,'event.json');
 fs.writeFileSync(f,JSON.stringify({inputs:{mission_id:missionId,mission,previous_mission_done:'AUCUNE'}}));return f;
}
function execMission(mission,missionId='RM-TEST-01'){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig3-'));const out=path.join(dir,'out');fs.writeFileSync(out,'');
 const r=spawnSync('bash',['-c',MISSION_CHECK],{env:{PATH:process.env.PATH,GITHUB_OUTPUT:out,MISSION_ID:missionId,GITHUB_EVENT_PATH:eventFile(dir,mission,missionId)},encoding:'utf8'});
 fs.rmSync(dir,{recursive:true,force:true});return {status:r.status,out:(r.stdout||'')+(r.stderr||'')};
}
test('mission publique : contenu confidentiel, lien de session, e-mail et liens externes refusés sans écho',()=>{
 const base='Corriger le bouton de la page de connexion et ajouter un test ';
 ok(execMission(base+'(voir https://github.com/DylanL-Dev/RestoManager/issues/317).'));
 ok(execMission(base+'sans aucun lien.'));
 const bad={
  session:base+'https://claude.ai/code/session_015FsH4hXFFtQ4KmHnyZDyC6',
  sessionId:base+'session_015FsH4hXFFtQ4KmHnyZDyC6',
  routine:base+'trig_01ABCDEFGH',
  email:base+'écrire à quelqu.un@example.com',
  external:base+'voir https://exemple.org/doc-interne',
  lookalike:base+'voir https://github.com/DylanL-Dev/RestoManager-prive/issues/1',
  otherRepo:base+'voir https://github.com/Autre/Depot/issues/1',
  secret:base+'clé sk-ant-api03-abcdefghijklmnop',
  url:base+'RM_CLAUDE_TRIGGER_URL',
 };
 for(const [k,m] of Object.entries(bad)){
  const r=execMission(m);ko(r,null);
  for(const frag of ['claude.ai','session_0','trig_01','example.com','exemple.org','Autre/Depot','sk-ant-api03','RestoManager-prive'])assert.ok(!r.out.includes(frag),`${k} : le contenu refusé ne doit pas être écrit dans les journaux`);
 }
});

test('journaux publics : le lien de session n\'est ni lu, ni écrit ; l\'URL du point d\'appel est un secret',()=>{
 assert.doesNotMatch(yml,/claude_code_session_url|Session : \$url|resp\.json/);
 assert.match(yml,/-o \/dev\/null/);
 assert.match(yml,/secrets\.RM_CLAUDE_TRIGGER_URL/);
 assert.doesNotMatch(yml,/trig_[A-Za-z0-9]{8,}/,'identifiant de routine publié dans le fichier');
 assert.doesNotMatch(yml,/https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[A-Za-z0-9_]{6,}/);
 const summary=yml.split('\n').filter(l=>l.includes('GITHUB_STEP_SUMMARY')||/echo "(Le lien|Prochaine|###)/.test(l)).join('\n');
 assert.doesNotMatch(summary,/\$url|session_url|claude\.ai/);
 assert.doesNotMatch(yml,/\bset -x\b|--verbose|curl[^\n]*\s-v\b/);
});

// ---- étape d'appel : codes HTTP, délai dépassé, aucune fuite dans les journaux ---------------
const CALL=stepScript('Appel unique de la tâche Claude'),CONF=stepScript('Vérification de la configuration');
const SECRET_TOKEN='tok_SECRET_VALUE_1234567890',SECRET_URL='https://api.anthropic.com/v1/claude_code/routines/trig_SECRETROUTINE01/fire';
function execCall(curlBody){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig4-'));const bin=path.join(dir,'bin');fs.mkdirSync(bin);const out=path.join(dir,'out');fs.writeFileSync(out,'');
 fs.writeFileSync(path.join(bin,'curl'),'#!/usr/bin/env bash\n'+curlBody+'\n',{mode:0o755});
 const r=spawnSync('bash',['-c',CALL],{env:{PATH:`${bin}:${process.env.PATH}`,GITHUB_OUTPUT:out,GITHUB_SERVER_URL:'https://github.com',GITHUB_REPOSITORY:'DylanL-Dev/RestoManager',GITHUB_RUN_ID:'7',
  TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL,MISSION_ID:'RM-T-1',GITHUB_EVENT_PATH:eventFile(dir,'Mission de test publique sans secret.')},encoding:'utf8'});
 const code=(fs.readFileSync(out,'utf8').match(/^code=(.*)$/m)||[])[1];fs.rmSync(dir,{recursive:true,force:true});
 return {status:r.status,code,log:(r.stdout||'')+(r.stderr||'')};
}
test('appel : codes HTTP relevés, délai dépassé et coupure réseau → 000 (état indéterminé), un seul appel',()=>{
 for(const [body,expect] of [
  ['echo -n 200',  '200'],['echo -n 429; exit 0','429'],['echo -n 502; exit 0','502'],
  ['echo -n 000; exit 28','000'],                       // délai dépassé : curl affiche 000 et sort en erreur (pas « 000000 »)
  ['exit 7','000'],                                      // connexion impossible, rien affiché
  ['echo -n garbage; exit 0','000'],                     // sortie inattendue
 ]){
  const r=execCall(body);assert.equal(r.status,0,r.log);assert.equal(r.code,expect,body);
  assert.ok(!r.log.includes(SECRET_TOKEN)&&!r.log.includes('SECRETROUTINE')&&!r.log.includes('Mission de test'),'fuite dans les journaux : '+r.log);
 }
});
test('appel : un seul curl, corps de réponse jamais écrit',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig5-'));const bin=path.join(dir,'bin');fs.mkdirSync(bin);const log=path.join(dir,'argv');
 fs.writeFileSync(path.join(bin,'curl'),`#!/usr/bin/env bash\necho CALL >> "${log}"; printf '%s ' "$@" > "${log}.args"\necho -n 200\n`,{mode:0o755});
 const out=path.join(dir,'out');fs.writeFileSync(out,'');
 spawnSync('bash',['-c',CALL],{env:{PATH:`${bin}:${process.env.PATH}`,GITHUB_OUTPUT:out,GITHUB_SERVER_URL:'https://github.com',GITHUB_REPOSITORY:'a/b',GITHUB_RUN_ID:'7',TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL,MISSION_ID:'RM-T-1',GITHUB_EVENT_PATH:eventFile(dir,'x'.repeat(30))},encoding:'utf8'});
 const calls=fs.readFileSync(log,'utf8').trim().split('\n'),args=fs.readFileSync(log+'.args','utf8');fs.rmSync(dir,{recursive:true,force:true});
 assert.equal(calls.length,1);assert.match(args,/-o \/dev\/null/);assert.match(args,/--max-time 30/);
});
test('configuration : secrets absents, URL invalide ou mission illisible → échec AVANT tout appel',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig6-'));const ev=eventFile(dir,'Mission de test publique sans secret.');
 const run=env=>spawnSync('bash',['-c',CONF],{env:{PATH:process.env.PATH,GITHUB_EVENT_PATH:ev,...env},encoding:'utf8'});
 assert.notEqual(run({TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL,GITHUB_EVENT_PATH:path.join(dir,'absent.json')}).status,0);
 assert.notEqual(run({TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL,GITHUB_EVENT_PATH:eventFile(dir,'court')}).status,0);
 fs.writeFileSync(ev,JSON.stringify({inputs:{mission_id:'RM-T-1',mission:'Mission de test publique sans secret.'}}));
 assert.notEqual(run({TOKEN:'',ROUTINE_URL:SECRET_URL}).status,0);
 assert.notEqual(run({TOKEN:SECRET_TOKEN,ROUTINE_URL:''}).status,0);
 assert.notEqual(run({TOKEN:SECRET_TOKEN,ROUTINE_URL:'https://exemple.org/v1/claude_code/routines/trig_x/fire'}).status,0);
 const good=run({TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL});assert.equal(good.status,0,good.stderr);
 assert.ok(!(good.stdout+good.stderr).includes('SECRETROUTINE'));
});

// ---- cohérence ---------------------------------------------------------------------------
test('les constantes d\'étapes correspondent aux noms réels des étapes',()=>{
 const names=lines.filter(l=>/^\s+- name: /.test(l)).map(l=>l.replace(/^\s+- name: /,'').replace(/^"|"$/g,''));
 for(const k of ['CALL_STEP','CONFIRMED_STEP','QUOTA_STEP','REFUSED_STEP'])assert.ok(names.includes(WFENV[k]),k+' : '+WFENV[k]);
});
test('appel unique : aucune nouvelle tentative, un seul curl, délais bornés',()=>{
 assert.equal((yml.match(/\bcurl\b[^\n]*-X POST/g)||[]).length,1);
 assert.doesNotMatch(yml,/--retry|until |for attempt/);
 assert.match(yml,/--max-time 30/);assert.match(yml,/timeout-minutes: 3/);assert.match(yml,/cancel-in-progress: false/);
});
test('empreinte SHA-256 documentée = empreinte du workflow (variable RM_CLAUDE_WORKFLOW_SHA256)',()=>{
 const sha=crypto.createHash('sha256').update(fs.readFileSync(WF)).digest('hex');
 const doc=fs.readFileSync(path.join(root,'docs/automation/claude-trigger.md'),'utf8');
 const m=doc.match(/Empreinte SHA-256 du workflow[^\n]*: `([0-9a-f]{64})`/);
 assert.ok(m,'empreinte absente de la documentation');
 assert.equal(m[1],sha,'documentation et workflow désynchronisés : mettre à jour l\'empreinte (sha256sum .github/workflows/claude-trigger.yml)');
});

// ---- transmission effective et confidentialité de l'entrée « mission » ------------------------
test('appel : le texte complet de la mission est transmis à Claude (lu dans l\'événement)',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rmtrig7-'));const bin=path.join(dir,'bin');fs.mkdirSync(bin);const out=path.join(dir,'out');fs.writeFileSync(out,'');
 const cap=path.join(dir,'payload.json');
 fs.writeFileSync(path.join(bin,'curl'),`#!/usr/bin/env bash\nwhile [[ $# -gt 0 ]]; do [[ "$1" == --data ]] && printf '%s' "$2" > "${cap}"; shift; done\necho -n 200\n`,{mode:0o755});
 const mission='Corriger l\'alignement des boutons du plan de salle (ticket #318) — « accents », $(pas exécuté) et `backticks`.';
 const r=spawnSync('bash',['-c',CALL],{env:{PATH:`${bin}:${process.env.PATH}`,GITHUB_OUTPUT:out,GITHUB_SERVER_URL:'https://github.com',GITHUB_REPOSITORY:'DylanL-Dev/RestoManager',GITHUB_RUN_ID:'42',
  TOKEN:SECRET_TOKEN,ROUTINE_URL:SECRET_URL,MISSION_ID:'RM-DESIGN-02',GITHUB_EVENT_PATH:eventFile(dir,mission,'RM-DESIGN-02')},encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 const body=JSON.parse(fs.readFileSync(cap,'utf8'));fs.rmSync(dir,{recursive:true,force:true});
 assert.ok(body.text.startsWith('Mission autorisée RM-DESIGN-02\n'),body.text);
 assert.ok(body.text.endsWith('\n\n'+mission),'mission tronquée ou altérée : '+body.text);
 assert.match(body.text,/actions\/runs\/42/);
 assert.ok(!(r.stdout+r.stderr).includes('plan de salle'),'mission écrite dans les journaux');
});
test('journaux publics : le texte de la mission n\'est jamais placé dans un bloc env: (affiché par GitHub)',()=>{
 assert.doesNotMatch(yml,/inputs\.mission\s*\}\}/,'inputs.mission ne doit pas être interpolé dans le workflow');
 assert.doesNotMatch(yml,/github\.event\.inputs\.mission\b(?!_)/);
 assert.equal((yml.match(/jq -r '\.inputs\.mission \/\/ ""' "\$GITHUB_EVENT_PATH"/g)||[]).length,2,'lecture de la mission depuis l\'événement (contrôle + appel)');
});
