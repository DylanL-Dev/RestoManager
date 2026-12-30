<?php
declare(strict_types=1);
// CLI only. Do not copy into any document root. This is a timed caller of the DEV Edge,
// not a scheduler replacement for the existing SQL reminder/outbox logic.
if(PHP_SAPI!=='cli'){http_response_code(404);exit(1);}
ini_set('display_errors','0');ini_set('log_errors','0');umask(0077);
const LF_DEV_WORKER='https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm015-mail';
function lf_cron_result(string $status,array $counts=[]): void {
    // Aggregate result only. Never print HTTP body, token, endpoint response, or mail payload.
    echo json_encode(['status'=>$status]+$counts).PHP_EOL;
}
$lock=null;$curl=null;
try{
    require __DIR__.'/relay-core.php';
    $cfg=lf_load_config(__DIR__);
    if(($cfg['environment']??null)!=='DEV'||($cfg['enabled']??false)!==true||($cfg['cron_enabled']??false)!==true){lf_cron_result('disabled');exit(0);}
    $secret=$cfg['worker_secret']??null;
    if(!is_string($secret)||strlen($secret)<32||strlen($secret)>256||$secret===($cfg['hmac_key']??null)||$secret===($cfg['ledger_key']??null)||preg_match('/[\x00-\x20\x7f]/',$secret)!==0||!function_exists('curl_init'))throw new RuntimeException('Configuration');
    $lock=lf_lock($cfg['state_dir'],'cron.lock');
    if($lock===false){lf_cron_result('busy');exit(0);}
    $blockPath=$cfg['state_dir'].DIRECTORY_SEPARATOR.'blocked.json';
    if(file_exists($blockPath)){lf_cron_result('blocked');exit(1);}
    $curl=curl_init(LF_DEV_WORKER);if($curl===false)throw new RuntimeException('Configuration');
    $buffer='';
    if(!curl_setopt_array($curl,[
        CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>'{}',CURLOPT_HTTPHEADER=>['Authorization: Bearer '.$secret,'Content-Type: application/json'],
        CURLOPT_FOLLOWLOCATION=>false,CURLOPT_MAXREDIRS=>0,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_CONNECTTIMEOUT=>10,CURLOPT_TIMEOUT=>90,
        CURLOPT_WRITEFUNCTION=>static function($ch,string $chunk)use(&$buffer):int{
            if(strlen($buffer)+strlen($chunk)>4096)return 0;$buffer.=$chunk;return strlen($chunk);
        },
    ]))throw new RuntimeException('Configuration');
    if(curl_exec($curl)!==true||curl_getinfo($curl,CURLINFO_RESPONSE_CODE)!==200)throw new RuntimeException('Worker');
    $answer=json_decode($buffer,true,8,JSON_THROW_ON_ERROR);
    if(!is_array($answer)||!is_int($answer['delivered']??null)||!is_int($answer['failed']??null))throw new RuntimeException('Worker');
    $counts=[];foreach(['delivered','failed','skipped','blocked','uncertain'] as $name){$v=$answer[$name]??0;if(!is_int($v)||$v<0||$v>100)throw new RuntimeException('Worker');$counts[$name]=$v;}
    if(isset($answer['reminderError'])&&!is_bool($answer['reminderError']))throw new RuntimeException('Worker');
    $counts['reminder_error']=$answer['reminderError']??false;
    if($counts['blocked']>0&&!lf_atomic_json($blockPath,['reason'=>'blocked_recipient']))throw new RuntimeException('State');
    lf_cron_result(($counts['failed']||$counts['blocked']||$counts['reminder_error'])?'attention':'ok',$counts);
    $exit=($counts['failed']||$counts['blocked']||$counts['reminder_error'])?1:0;
}catch(Throwable){lf_cron_result('unavailable');$exit=1;}
finally{if($curl!==null&&$curl!==false)curl_close($curl);if($lock!==null&&$lock!==false)lf_unlock($lock);}
exit($exit??1);
