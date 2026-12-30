<?php
declare(strict_types=1);
// Only the entry point belongs in the docroot. All config and state are private.
const LF_RELAY_HOST = 'mail-dev.livefloor.fr';
const LF_SENDER = 'reservation@livefloor.fr';
const LF_MAX_BODY = 184320;
function lf_result(int $status, string $code): array { return [$status, ['error'=>$code]]; }
function lf_hex_key(mixed $v): bool { return is_string($v) && preg_match('/\A[0-9a-f]{64}\z/D',$v)===1; }
function lf_header(mixed $v,int $max): bool {
    return is_string($v)&&trim($v)!==''&&strlen($v)<=$max&&preg_match('//u',$v)===1&&preg_match('/[\x00-\x1f\x7f]/',$v)===0;
}
function lf_content(mixed $v,int $max): bool {
    return is_string($v)&&$v!==''&&strlen($v)<=$max&&strpos($v,"\0")===false&&preg_match('//u',$v)===1;
}
function lf_email(mixed $v): bool {
    return lf_header($v,254)&&filter_var($v,FILTER_VALIDATE_EMAIL)!==false;
}
function lf_private_mode(string $file): bool {
    $mode=@fileperms($file);return $mode!==false&&($mode&0077)===0;
}
function lf_outside(string $path,string $root): bool {
    $r=realpath($root);$p=realpath($path);
    return $r!==false&&$p!==false&&$p!==$r&&!str_starts_with($p,$r.DIRECTORY_SEPARATOR);
}
function lf_state_ok(mixed $state): bool {
    return is_string($state)&&realpath($state)===$state&&is_dir($state)&&!is_link($state)&&lf_private_mode($state)&&is_writable($state);
}
function lf_load_config(string $base,?string $docroot=null): array {
    $path=$base.DIRECTORY_SEPARATOR.'config.php';
    if(!is_file($path)||is_link($path)||!lf_private_mode($path)||($docroot!==null&&!lf_outside($path,$docroot)))throw new RuntimeException('Configuration');
    $cfg=require $path;
    if(!is_array($cfg)||!lf_state_ok($cfg['state_dir']??null)||($docroot!==null&&!lf_outside($cfg['state_dir'],$docroot)))throw new RuntimeException('Configuration');
    return $cfg;
}
function lf_atomic_json(string $target,array $value): bool {
    // All readers/writers of ledger state hold the same relay.lock. A pre-submit
    // recorded state is never removed or re-sent automatically.
    $tmp=$target.'.tmp.'.bin2hex(random_bytes(12));
    $f=@fopen($tmp,'xb');if($f===false)return false;
    $ok=false;
    try {
        if(!@chmod($tmp,0600))return false;
        $data=json_encode($value,JSON_THROW_ON_ERROR);
        for($offset=0,$len=strlen($data);$offset<$len;){
            $written=@fwrite($f,substr($data,$offset));if($written===false||$written===0)return false;$offset+=$written;
        }
        if(!@fflush($f)||!function_exists('fsync')||!@fsync($f))return false;
        $ok=true;
    }finally{
        fclose($f);
        if(!$ok)@unlink($tmp);
    }
    if(!@rename($tmp,$target)){@unlink($tmp);return false;}
    return true;
}
function lf_read_record(string $path): ?array {
    if(is_link($path))throw new RuntimeException('State');
    if(!file_exists($path))return null;
    if(!is_file($path)||!lf_private_mode($path)||filesize($path)>4096)throw new RuntimeException('State');
    $value=json_decode((string)@file_get_contents($path),true,8,JSON_THROW_ON_ERROR);
    if(!is_array($value))throw new RuntimeException('State');
    return $value;
}
function lf_lock(string $directory,string $file) {
    $path=$directory.DIRECTORY_SEPARATOR.$file;
    if(is_link($path))return false;
    $f=@fopen($path,'c+b');
    if($f===false)return false;
    if(!@chmod($path,0600)||!@flock($f,LOCK_EX|LOCK_NB)){fclose($f);return false;}
    return $f;
}
function lf_unlock($f): void { @flock($f,LOCK_UN);fclose($f); }
function lf_handle(array $cfg,array $request,callable $sender,int $now): array {
    // Fail closed on any mismatch. HTTPS is determined by the web server,
    // never by a request-supplied forwarding header.
    if(($request['method']??null)!=='POST')return lf_result(405,'METHOD');
    if(($request['host']??null)!==LF_RELAY_HOST||!in_array($request['https']??null,['on','1'],true))return lf_result(403,'FORBIDDEN');
    if(($request['content_type']??null)!=='application/json')return lf_result(422,'INVALID');
    if(($cfg['enabled']??false)!==true)return lf_result(503,'DISABLED');
    if(($cfg['environment']??null)!=='DEV'||!lf_hex_key($cfg['hmac_key']??null)||!lf_hex_key($cfg['ledger_key']??null)||$cfg['hmac_key']===$cfg['ledger_key']||!lf_email($cfg['test_recipient']??null)||!lf_state_ok($cfg['state_dir']??null)||!is_int($cfg['daily_limit']??null)||$cfg['daily_limit']<1||$cfg['daily_limit']>20)return lf_result(503,'CONFIGURATION');
    $id=$request['id']??null;$ts=$request['timestamp']??null;$sig=$request['signature']??null;$body=$request['body']??null;
    if(!is_string($id)||preg_match('/\Arm015-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/D',$id)!==1||!is_string($ts)||preg_match('/\A\d{10}\z/D',$ts)!==1||abs($now-(int)$ts)>90||!lf_hex_key($sig)||!is_string($body)||strlen($body)<2||strlen($body)>LF_MAX_BODY)return lf_result(403,'FORBIDDEN');
    $expected=hash_hmac('sha256',"lf-mail-v1\n".$ts."\n".$id."\n".$body,hex2bin($cfg['hmac_key']));
    if(!hash_equals($expected,$sig))return lf_result(403,'FORBIDDEN');
    try {
        $message=json_decode($body,true,8,JSON_THROW_ON_ERROR);
        if(!is_array($message)||array_is_list($message))return lf_result(422,'INVALID');
        $keys=array_keys($message);sort($keys,SORT_STRING);
        if($keys!==['fromName','html','subject','text','to']||!lf_email($message['to'])||$message['to']!==$cfg['test_recipient']||!lf_header($message['fromName'],256)||!lf_header($message['subject'],512)||!lf_content($message['text'],20480)||!lf_content($message['html'],112640))return lf_result(422,'INVALID');
    }catch(Throwable){return lf_result(422,'INVALID');}

    $dir=$cfg['state_dir'];$lock=lf_lock($dir,'relay.lock');
    if($lock===false)return lf_result(409,'BUSY');
    try{
        $fingerprint=hash_hmac('sha256',$body,hex2bin($cfg['ledger_key']));
        $hash=hash('sha256',$id);$receipt='o2s-'.$hash;$recordPath=$dir.DIRECTORY_SEPARATOR.$hash.'.json';
        $old=lf_read_record($recordPath);
        if($old!==null){
            if(!lf_hex_key($old['fingerprint']??null)||!is_string($old['state']??null))return lf_result(409,'UNCERTAIN');
            if(!hash_equals($old['fingerprint'],$fingerprint))return lf_result(409,'CONFLICT');
            if($old['state']==='accepted')return [200,['id'=>$receipt]];
            // In-flight, failure, crash, or ambiguous MTA acceptance: never send twice.
            return lf_result(409,'UNCERTAIN');
        }
        $counterPath=$dir.DIRECTORY_SEPARATOR.'daily.json';$date=gmdate('Y-m-d',$now);$counter=lf_read_record($counterPath);
        if($counter!==null&&(!is_string($counter['day']??null)||!is_int($counter['count']??null)||$counter['count']<0||$counter['count']>20||$counter['day']>$date))return lf_result(503,'UNAVAILABLE');
        $count=$counter!==null&&$counter['day']===$date?$counter['count']:0;
        if($count>=$cfg['daily_limit'])return lf_result(429,'LIMIT_REACHED');
        if(!lf_atomic_json($counterPath,['day'=>$date,'count'=>$count+1]))return lf_result(503,'UNAVAILABLE');
        // Reserve on durable local storage BEFORE entering the non-idempotent MTA.
        if(!lf_atomic_json($recordPath,['fingerprint'=>$fingerprint,'state'=>'sending']))return lf_result(503,'UNAVAILABLE');
        try{$accepted=$sender($message,$receipt)===true;}catch(Throwable){$accepted=false;}
        if(!$accepted)return lf_result(409,'UNCERTAIN');
        if(!lf_atomic_json($recordPath,['fingerprint'=>$fingerprint,'state'=>'accepted']))return lf_result(409,'UNCERTAIN');
        return [200,['id'=>$receipt]];
    }catch(Throwable){
        // A corrupt/wrong state, unexpected exceptions, full disk, etc. must not cause another send.
        return lf_result(503,'UNAVAILABLE');
    }finally{lf_unlock($lock);}
}
function lf_encode_header(string $value): string {
    // UTF-8 RFC2047 encoded words split without breaking UTF-8 characters.
    $parts=[];$chunk='';
    foreach(preg_split('//u',$value,-1,PREG_SPLIT_NO_EMPTY) as $char){
        if(strlen($chunk.$char)>36){$parts[]='=?UTF-8?B?'.base64_encode($chunk).'?=';$chunk='';}
        $chunk.=$char;
    }
    if($chunk!=='')$parts[]='=?UTF-8?B?'.base64_encode($chunk).'?=';
    return implode(' ',$parts);
}
function lf_native_payload(array $message,string $receipt): array {
    $boundary='lf-'.bin2hex(random_bytes(16));
    $headers=[
        'From'=>lf_encode_header($message['fromName']).' <'.LF_SENDER.'>',
        'Reply-To'=>LF_SENDER,
        'MIME-Version'=>'1.0',
        'Content-Type'=>'multipart/alternative; boundary="'.$boundary.'"',
        'Message-ID'=>'<'.$receipt.'@livefloor.fr>',
    ];
    $part=static fn(string $kind,string $content):string=>'--'.$boundary."\r\nContent-Type: ".$kind."; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n".rtrim(chunk_split(base64_encode($content),76,"\r\n"),"\r\n")."\r\n";
    $body=$part('text/plain',$message['text']).$part('text/html',$message['html']).'--'.$boundary."--\r\n";
    return [$message['to'],lf_encode_header($message['subject']),$body,$headers];
}
function lf_send_native(array $message,string $receipt): bool {
    // PHP accepts into the host MTA. TRUE is acceptance, never inbox delivery.
    // The extra envelope argument is fixed, not derived from untrusted input.
    [$to,$subject,$body,$headers]=lf_native_payload($message,$receipt);
    return @mail($to,$subject,$body,$headers,'-f'.LF_SENDER);
}
