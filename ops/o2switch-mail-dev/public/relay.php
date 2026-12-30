<?php
declare(strict_types=1);
// Deploy ONLY this entry point in the dedicated DEV webroot. Nothing is enabled by default.
ini_set('display_errors','0');ini_set('log_errors','0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
umask(0077);
try {
    $private=dirname(__DIR__).'/livefloor-mail-dev-private';
    // Dedicated docroot, exact private sibling; no path derived from request.
    $root=$_SERVER['DOCUMENT_ROOT']??'';
    $privateReal=realpath($private);$rootReal=is_string($root)&&str_starts_with($root,'/')?realpath($root):false;
    if($rootReal===false||$privateReal===false||$privateReal===$rootReal||str_starts_with($privateReal,$rootReal.DIRECTORY_SEPARATOR)||is_link($private))throw new RuntimeException('Configuration');
    $mode=@fileperms($private);$core=$private.'/relay-core.php';$coreMode=@fileperms($core);
    if($mode===false||($mode&0077)!==0||$coreMode===false||($coreMode&0077)!==0||!is_file($core)||is_link($core))throw new RuntimeException('Configuration');
    require $core;
    $cfg=lf_load_config($private,$root);
    $length=$_SERVER['CONTENT_LENGTH']??'';
    $body=(is_string($length)&&ctype_digit($length)&&(int)$length<=LF_MAX_BODY)
        ?file_get_contents('php://input',false,null,0,LF_MAX_BODY+1):false;
    $request=['method'=>$_SERVER['REQUEST_METHOD']??null,'host'=>$_SERVER['HTTP_HOST']??null,'https'=>$_SERVER['HTTPS']??null,
        'content_type'=>$_SERVER['CONTENT_TYPE']??null,'timestamp'=>$_SERVER['HTTP_X_LF_TIMESTAMP']??null,
        'id'=>$_SERVER['HTTP_IDEMPOTENCY_KEY']??null,'signature'=>$_SERVER['HTTP_X_LF_SIGNATURE']??null,'body'=>$body];
    [$status,$payload]=lf_handle($cfg,$request,'lf_send_native',time());
}catch(Throwable){$status=503;$payload=['error'=>'CONFIGURATION'];}
http_response_code($status);echo json_encode($payload);
