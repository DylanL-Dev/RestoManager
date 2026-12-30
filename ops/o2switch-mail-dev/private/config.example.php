<?php
declare(strict_types=1);
// EXAMPLE ONLY. Copy as config.php outside document root, mode 0600.
// Leave credentials EMPTY in repository; enter actual generated secrets privately on server.
return [
    'environment'=>'DEV',
    'enabled'=>false,
    'cron_enabled'=>false,
    'hmac_key'=>'',          // 32 random bytes, lowercase hex; same value in DEV Edge
    'ledger_key'=>'',        // separate 32 random bytes, stable for durable ledger
    'worker_secret'=>'',     // same DEV Edge worker secret, NEVER service_role
    'test_recipient'=>'',    // exact user-approved test inbox ONLY
    'state_dir'=>__DIR__.'/state', // absolute realpath, private directory mode 0700
    'daily_limit'=>10,       // maximum 20, DEV tests only
];
