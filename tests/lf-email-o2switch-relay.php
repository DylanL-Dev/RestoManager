<?php
declare(strict_types=1);
// No real MTA, network or credentials. PHP >=8.1; run manually or via Node harness.
require __DIR__.'/../ops/o2switch-mail-dev/private/relay-core.php';
function require_equal(mixed $actual,mixed $expected,string $message): void {
    if($actual!==$expected)throw new RuntimeException($message);
}
function remove_fixture(string $dir): void {
    foreach(scandir($dir) as $file){if($file!=='.'&&$file!=='..')unlink($dir.'/'.$file);}rmdir($dir);
}
$dir=sys_get_temp_dir().'/lf-mail-'.bin2hex(random_bytes(6));mkdir($dir,0700);umask(0077);
$now=1798650000;
$cfg=['enabled'=>true,'environment'=>'DEV','hmac_key'=>str_repeat('11',32),'ledger_key'=>str_repeat('22',32),
    'test_recipient'=>'only-test@example.test','daily_limit'=>3,'state_dir'=>realpath($dir)];
$message=['to'=>'only-test@example.test','fromName'=>'Établissement fictif','subject'=>'Confirmation fictive','text'=>'TEST-PII-FIXTURE','html'=>'<p>Fictif</p>'];
$id='rm015-12345678-1234-4234-8234-123456789abc';
$make=static function(array $m,string $key,int $ts)use($cfg):array{
    $body=json_encode($m,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
    return ['method'=>'POST','host'=>LF_RELAY_HOST,'https'=>'on','content_type'=>'application/json','id'=>$key,'timestamp'=>(string)$ts,
      'signature'=>hash_hmac('sha256',"lf-mail-v1\n".$ts."\n".$key."\n".$body,hex2bin($cfg['hmac_key'])),'body'=>$body];
};
$sendCount=0;
$send=static function($mail,$receipt)use(&$sendCount,$message):bool{
    $sendCount++;
    require_equal($mail,$message,'exact fixture passed to fake MTA');
    $payload=lf_native_payload($mail,$receipt);
    require_equal($payload[0],$message['to'],'single recipient');
    require_equal($payload[3]['Reply-To'],LF_SENDER,'fixed reply');
    require_equal(str_ends_with($payload[3]['From'],' <'.LF_SENDER.'>'),true,'fixed sender');
    require_equal(str_contains($payload[2],'Content-Type: text/plain'),true,'text MIME');
    require_equal(str_contains($payload[2],'Content-Type: text/html'),true,'HTML MIME');
    return true;
};
try{
    $r=$make($message,$id,$now);
    require_equal(lf_handle(array_replace($cfg,['enabled'=>false]),$r,$send,$now),[503,['error'=>'DISABLED']],'default off');
    require_equal(lf_handle(array_replace($cfg,['environment'=>'PROD']),$r,$send,$now),[503,['error'=>'CONFIGURATION']],'DEV only');
    require_equal(lf_handle($cfg,array_replace($r,['https'=>'off']),$send,$now),[403,['error'=>'FORBIDDEN']],'HTTP refused');
    require_equal(lf_handle($cfg,array_replace($r,['host'=>'other.example.test']),$send,$now),[403,['error'=>'FORBIDDEN']],'exact host');
    require_equal(lf_handle($cfg,array_replace($r,['body'=>$r['body'].' ']),$send,$now),[403,['error'=>'FORBIDDEN']],'tamper');
    require_equal(lf_handle($cfg,$make($message,$id,$now-91),$send,$now),[403,['error'=>'FORBIDDEN']],'stale');
    require_equal(lf_handle($cfg,$make($message,'../escape',$now),$send,$now),[403,['error'=>'FORBIDDEN']],'path refused');
    require_equal(lf_handle($cfg,$make(array_replace($message,['to'=>'other@example.test']),$id,$now),$send,$now),[422,['error'=>'INVALID']],'test allowlist');
    require_equal(lf_handle($cfg,$make(array_replace($message,['subject'=>"Fake\nBcc: other@example.test"]),$id,$now),$send,$now),[422,['error'=>'INVALID']],'header injection');
    require_equal($sendCount,0,'no call after rejects');
    $busy=lf_lock($cfg['state_dir'],'relay.lock');
    if($busy===false)throw new RuntimeException('fixture lock');
    require_equal(lf_handle($cfg,$r,$send,$now),[409,['error'=>'BUSY']],'overlapping call');
    lf_unlock($busy);
    $first=lf_handle($cfg,$r,$send,$now);
    require_equal($first,[200,['id'=>'o2s-'.hash('sha256',$id)]],'accepted stable receipt');
    require_equal(lf_handle($cfg,$r,$send,$now),$first,'signed replay same receipt');
    require_equal(lf_handle($cfg,$make($message,$id,$now+10),$send,$now+10),$first,'new signature stable receipt');
    require_equal(lf_handle($cfg,$make(array_replace($message,['text'=>'changed']),$id,$now),$send,$now),[409,['error'=>'CONFLICT']],'different body no submit');
    require_equal($sendCount,1,'one MTA handoff');
    $id2='rm015-12345678-1234-4234-8234-123456789abd';
    $failureCount=0;$failure=static function()use(&$failureCount):bool{$failureCount++;return false;};
    $r2=$make($message,$id2,$now);
    require_equal(lf_handle($cfg,$r2,$failure,$now),[409,['error'=>'UNCERTAIN']],'MTA false ambiguous');
    require_equal(lf_handle($cfg,$r2,$failure,$now),[409,['error'=>'UNCERTAIN']],'never resubmit uncertain');
    require_equal($failureCount,1,'failure call once');
    $id3='rm015-12345678-1234-4234-8234-123456789abe';
    $crashCount=0;$crash=static function()use(&$crashCount):bool{$crashCount++;throw new RuntimeException('simulated crash');};
    $r3=$make($message,$id3,$now);
    require_equal(lf_handle($cfg,$r3,$crash,$now),[409,['error'=>'UNCERTAIN']],'MTA exception ambiguous');
    require_equal(lf_handle($cfg,$r3,$crash,$now),[409,['error'=>'UNCERTAIN']],'exception never resubmits');
    require_equal($crashCount,1,'exception call once');
    $id4='rm015-12345678-1234-4234-8234-123456789abf';
    require_equal(lf_handle($cfg,$make($message,$id4,$now),$send,$now),[429,['error'=>'LIMIT_REACHED']],'daily cap across ids');
    require_equal($sendCount,1,'cap did not submit');
    foreach(glob($dir.'/*.json') as $path){
        $body=file_get_contents($path);
        foreach([$message['to'],$message['text'],$message['html'],$message['subject'],$cfg['hmac_key'],$cfg['ledger_key'],$id] as $private)require_equal(str_contains($body,$private),false,'no plaintext PII, credential or raw id in ledger');
        require_equal(lf_private_mode($path),true,'private state mode');
    }
    echo "PASS: PHP relay authentication, exact scope, replay, conflict, MTA uncertainty, locking, daily cap, private ledger, MIME (no real mail)\n";
}finally{remove_fixture($dir);}
