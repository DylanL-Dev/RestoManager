'use strict';
// Proposed protected preflight. Keeps the historical proof intact; only the
// exact approved #400 reconciliation is accepted. No server/network changes.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const OLD='38157091e7a38bede636d0afb358dddd9ae42aad';
const DEV='8af26aabfc70ea84c5859f08052c3cd4be6a9cbb';
const RECONCILED='a196d8235034deabe3580abe7fe9502cf66ac034';
const OLD_TREE='64391ea5b1baef29cb3f91c718e2c3bf05ba63bf';
const MERGE_TREE='ad253c939b1fe50d71bfa92e688bef90476e8a59';
const FIRST_QA='185ae93144c959e0439dec7775790fb026eeb494';
const FIRST_QA_TREE='f832fa168c408a27580cdf0c30972a822106b99e';
const HOSTED_ATTEMPT='a0890a654c6ab391a0f5761ca5376f35d462062d';
const HOSTED_ATTEMPT_TREE='069950559e704572f328aa9717a988110be0146a';
const DELTA=Object.freeze({
  "app-release.json": "fc791228301cac047be6abd55dc5779e31733555",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_20261223.md": "4b9905cd97088d783328458fff85c99de55d8937",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-mobile-dark.png": "97701d87b6613e55bf437651bbd7196f9e5050e9",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-mobile-light.png": "b347727d0405bca983610962687d3673c106fa88",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-pc-dark.png": "6a96acc403015b845fc857e6d69f26f45970a97e",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-pc-light.png": "76d6d80f2301f22018374f79639a5da665e1610d",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-tablette-dark.png": "93c9d442138a4ea14bd79be7846f1845a53c11e8",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/apres-tablette-light.png": "a8f3d11476dd876157c1ae63192a7672baba057d",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-mobile-dark.png": "cd0e324e654a254cceb0979fe841cb1eff7f76fe",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-mobile-light.png": "23159ba2c6cca2a6720392e19a9ce849919a0a7c",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-pc-dark.png": "5f1e9e087eda8a9cf46e7a9c8bba6adda2e29b83",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-pc-light.png": "74ed4ba8e32e96fe0d50fad2733a07fd401c6af8",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-tablette-dark.png": "4d0a814c3819f3eca765ffa953f8662f33195700",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_assets/avant-tablette-light.png": "fdfb921f71d76220a47ebeab8adc685fd7a73e6f",
  "docs/audits/RM-ADD-CLIENT-UX-LOT0_RACCORD_20261226.md": "9052f534d3dd7c615c5c53d8ef9aa5ed0b121492",
  "docs/RELEASE_TRACKER.md": "7ff5480042a645922fbd817dc2b93e411852d217",
  "package.json": "c9605cd7294778787986c820f47abe2aa9f977d0",
  "service-v3.js": "3d32feebcb86fb835a9a128f6c4582dad49f4cbb",
  "sw.js": "8cfa8d280f5cd1e774be1800e9f88887553b90b6",
  "tests/browser/rm-add-client-ux-lot0.cjs": "d10146b86022c67fa157b8e33ceb3ca4b23049fe",
  "tests/lf405-cache.test.cjs": "187a53536b8fe25bbcb88e123f47e8d4739a7074",
  "tests/rm-add-client-ux-lot0.test.cjs": "0961631bdd3a0134875aa757f19188491ffc9175",
  "tests/rm-release-03-boot.test.cjs": "9377cf1e49e9a7d7c7594b3497cea288e57bbc7e",
  "tests/rm-release-05-cache.test.cjs": "8bc3ec62b63a8025716722b36663c7a2fd6dd0af",
  "v3-connected.html": "e4e71de9dcd997c10556f0e472ba27dd18572e66"
});
const QA_ONLY=['tests/browser/lf366-qa/candidate.cjs','tests/browser/lf366-qa/hosted-transport.cjs','tests/browser/lf366-qa/reconciled-candidate.cjs'].sort();
const RETRY_ONLY=['tests/browser/lf366-qa/pilot.test.cjs','tests/browser/lf366-qa/reconciled-candidate.cjs'].sort();
const RELEASE_ONLY=[...RETRY_ONLY,'tests/browser/lf366-qa/qa366-hosted.cjs'].sort();
const LOT0='service-v3.js?v=20261116-rm013a1-rmux02.2d-rm05c1-roomsraccord2-lot0fix1';
function verifyReconciled(root,released) {
 const git=(...args)=>execFileSync('git',args,{cwd:root}).toString().trim();
 const paths=(a,b)=>git('diff','--name-only',a,b).split('\n').filter(Boolean).sort();
 assert.match(released,/^[a-f0-9]{40}$/);
 assert.equal(git('rev-parse','HEAD'),released);
 assert.equal(git('status','--porcelain','--untracked-files=no'),'');
 assert.equal(git('rev-parse',OLD+'^{tree}'),OLD_TREE);
 assert.equal(git('rev-parse',RECONCILED+'^{tree}'),MERGE_TREE);
 assert.equal(git('show','-s','--format=%P',RECONCILED),OLD+' '+DEV);
 assert.deepEqual(paths(OLD,RECONCILED),Object.keys(DELTA).sort());
 for(const [file,sha] of Object.entries(DELTA))assert.equal(git('rev-parse',RECONCILED+':'+file),sha,file);
 assert.equal(git('rev-parse',FIRST_QA+'^{tree}'),FIRST_QA_TREE);
 assert.equal(git('show','-s','--format=%P',FIRST_QA),RECONCILED,'first exact QA-only child');
 assert.deepEqual(paths(RECONCILED,FIRST_QA),QA_ONLY);
 assert.equal(git('rev-parse',HOSTED_ATTEMPT+'^{tree}'),HOSTED_ATTEMPT_TREE);
 assert.equal(git('show','-s','--format=%P',HOSTED_ATTEMPT),FIRST_QA,'retry exact QA-only child');
 assert.deepEqual(paths(FIRST_QA,HOSTED_ATTEMPT),RETRY_ONLY);
 const releaseDelta=released===HOSTED_ATTEMPT?[]:RELEASE_ONLY;
 if(releaseDelta.length)assert.equal(git('show','-s','--format=%P',released),HOSTED_ATTEMPT,'release QA-only child of the exact hosted attempt');
 assert.deepEqual(paths(HOSTED_ATTEMPT,released),releaseDelta);
 assert.deepEqual(paths(RECONCILED,released),[...new Set([...QA_ONLY,...RETRY_ONLY,...releaseDelta])].sort());
 const html=git('show',released+':v3-connected.html'), sw=git('show',released+':sw.js');
 assert.ok(html.includes(LOT0) && sw.includes(JSON.stringify(LOT0)));
 assert.ok(sw.includes('-lf366-policy1-lot0fix1'));
 assert.ok(sw.includes('lf366-policy1|-lot0fix1)$/.test')&&sw.includes('return exact||Response.error();'));
 return {old:OLD,dev:DEV,reconciled:RECONCILED,lot0:LOT0};
}
module.exports={verifyReconciled,LOT0};
