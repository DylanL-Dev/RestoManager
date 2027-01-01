<?php
declare(strict_types=1);
// No mail or socket calls. Synthetic CLI-only shim, intentionally not P01.
function reject(): never { fwrite(STDERR,"FAIL synthetic relay request\n"); exit(2); }
if (PHP_VERSION !== '8.1.34' || function_exists('mail') || function_exists('fsockopen') || function_exists('stream_socket_client') || PHP_SAPI !== 'cli' || $argc !== 2 || !is_dir($argv[1]) || is_link($argv[1])) reject();
$dir=$argv[1];
$in=stream_get_contents(STDIN,4097);
if ($in===false || strlen($in)>4096) reject();
try {$r=json_decode($in,true,16,JSON_THROW_ON_ERROR);} catch(Throwable) {reject();}
if (!is_array($r) || array_is_list($r)) reject();
$keys=array_keys($r);sort($keys);
if ($keys!==['event','id','receipt','recipient']) reject();
if (!is_string($r['id']) || !preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D',$r['id'])) reject();
if (!in_array($r['event'],['confirmed','reminder'],true) || $r['recipient']!=='synthetic@example.test') reject();
if ($r['receipt']!=='o2s-'.hash('sha256','rm015-'.$r['id'])) reject();
umask(0077);
$lock=fopen($dir.'/.relay.lock','c');
if ($lock===false || !flock($lock,LOCK_EX)) reject();
$file=$dir.'/'.$r['id'].'.json';
if (file_exists($file)) {flock($lock,LOCK_UN);fclose($lock);reject();}
$temp=tempnam($dir,'.pending-');
if ($temp===false) reject();
$body=json_encode($r,JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)."\n";
$f=fopen($temp,'wb'); if ($f===false) reject();
if (fwrite($f,$body)!==strlen($body)||!fflush($f)||!fsync($f)) {fclose($f);unlink($temp);reject();}
fclose($f);
// File data is fsynced; directory rename crash durability is intentionally NOT claimed.
if (!rename($temp,$file)) {unlink($temp);reject();}
flock($lock,LOCK_UN);fclose($lock);
echo "PASS synthetic persisted acceptance\n";

