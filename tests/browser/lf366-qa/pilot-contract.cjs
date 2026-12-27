'use strict';

const assert = require('node:assert/strict');
const G = require('./guard.cjs');
const check = (condition, label) => assert.ok(condition,label);
const matches = (value,pattern) => typeof value === 'string' && pattern.test(value);
const sha = /^[a-f0-9]{40}$/;
const fixture = /^[A-Z][A-Z0-9]{0,3}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const stamp = value => matches(value,ISO) ? Date.parse(value) : NaN;

function protectedInputs(env,config) {
  check(env.RM366_QA_LIVE==='1' && env.GITHUB_ACTIONS==='true' && env.GITHUB_REPOSITORY==='DylanL-Dev/RestoManager' &&
    env.GITHUB_REF===G.PROTECTED_REF && env.RM366_QA_ENVIRONMENT==='rm-qa-render-dev' && matches(env.GITHUB_SHA,sha), 'prévol du lanceur');
  check(config?.repository===env.GITHUB_REPOSITORY && config.environment===env.RM366_QA_ENVIRONMENT && config.runnerRef===env.GITHUB_REF &&
    config.approvedRunnerSha===env.GITHUB_SHA && config.run===env.GITHUB_RUN_ID && config.attempt===env.GITHUB_RUN_ATTEMPT &&
    config.tenant===G.TENANT && config.backend===G.BACKEND && config.lf405Before===true && matches(config.productSha,sha) &&
    matches(config.armReceipt,/^[a-f0-9]{64}$/) && matches(env.GITHUB_RUN_ID,/^[1-9]\d{0,19}$/) &&
    matches(env.GITHUB_RUN_ATTEMPT,/^[1-9]\d{0,7}$/) && stamp(config.start)<stamp(config.armedAt) && stamp(config.armedAt)<stamp(config.end), 'attestation exacte');
  const deployment = /^[A-Za-z0-9._-]{3,96}$/;
  check(Array.isArray(config.managerDeploys) && config.managerDeploys.length===2 &&
    [...config.managerDeploys,config.stationDeploy,config.edgeVersion].every(value=>matches(value,deployment)), 'versions hébergées attestées');
  return {...config,runnerSha:env.GITHUB_SHA};
}

function stepPayload(step,ctx,target,ref) {
  if (step==='ranks-on' || step==='ranks-off') return {operation:'work-policy-set-ranks',settings:{ranksEnabled:step==='ranks-on'}};
  if (step==='enroll') {
    check(Object.hasOwn(ctx.posts,target),'poste fictif attendu');
    return {operation:'enroll',name:`${ctx.prefix}-${target}`};
  }
  if (['pair','open','close','accompany','cancel-claim','install','release'].includes(step)) {
    const post=ctx.posts[target];
    check(post,'poste fictif attendu');
    if (step==='pair') {
      check(matches(post.code,G.HEX),'code observé attendu');
      return {operation:'pair',code:post.code};
    }
    check(matches(post.credential,G.HEX),'poste observé attendu');
    if (step==='open') {
      check(matches(ctx.profiles[ref]?.id,G.UUID) && matches(ctx.profiles[ref]?.pin,/^\d{4}$/),'profil fictif attendu');
      return {operation:'open',post:post.credential,employee:ctx.profiles[ref].id,pin:ctx.profiles[ref].pin};
    }
    check(matches(post.token,G.HEX),'session du poste attendue');
    if (step==='close') return {operation:'close',post:post.credential,session:post.token};
    const reservation=ctx.reservations[ref],version=post.versions?.get(reservation);
    check(matches(reservation,G.UUID) && matches(version,G.UUID),'dossier et version observés attendus');
    return {operation:'action',post:post.credential,session:post.token,action:step,reservation,version};
  }
  const profile=ctx.profiles[target];
  check(profile,'profil fictif attendu');
  if (step==='create') {
    check(matches(profile.pin,/^\d{4}$/) && ['server','host'].includes(profile.role),'rôle et PIN fictifs attendus');
    return {operation:'create-profile',name:`${ctx.prefix}-${target}`,role:profile.role,pin:profile.pin};
  }
  const {id}=profile;
  check(matches(id,G.UUID),'profil observé attendu');
  if (step==='rank-a') return {operation:'assign-rank',id,rank:ctx.ranks[0],address:ctx.address};
  if (step==='reinforce-b') return {operation:'work-policy-set-reinforcement',id,settings:{rankId:ctx.ranks[1],service:ctx.address,minutes:15}};
  if (step==='clear-reinforcement') return {operation:'work-policy-clear-reinforcement',id,settings:{}};
  if (['allow-all','allergies-on','allergies-off'].includes(step)) {
    return {operation:'work-policy-set-permissions',id,settings:{workWithoutRank:true,allergiesAllowed:step==='allergies-on'}};
  }
  throw Error('étape de mutation inconnue');
}

function frame(ref,service,serverAt) {
  const at=stamp(serverAt),start=stamp(ref.start),end=stamp(ref.end);
  check(`${service?.day}:${service?.key}`===ref.address && stamp(service.from)===start && stamp(service.to)===end &&
    start<=at && at<end,'fenêtre réelle du service');
  return {end,remaining:end-at};
}

function deadline(ref,until,after,before) {
  const expiry=stamp(until),start=stamp(before),end=stamp(after),serviceEnd=stamp(ref.end);
  return start<=end && expiry>end && expiry<=serviceEnd &&
    expiry>=Math.min(serviceEnd,start+15*60_000)-2000 && expiry<=Math.min(serviceEnd,end+15*60_000)+2000;
}

function safeEvent(stage,verdict,data={}) {
  const stagePattern=/^[a-z][a-z0-9-]{0,40}$/;
  check(matches(stage,stagePattern) && matches(verdict,stagePattern),'code journal invalide');
  const result={stage,verdict};
  for (const [key,pattern] of Object.entries({ref:fixture,version:G.UUID,revision:/^\d{1,30}$/,entity:G.UUID,
    stamp:ISO,detail:stagePattern})) {
    if(data[key]===undefined)continue;
    check(matches(data[key],pattern),'valeur du journal invalide');
    result[key]=data[key];
  }
  return result;
}

module.exports={protectedInputs,stepPayload,frame,deadline,safeEvent,stamp,check};
