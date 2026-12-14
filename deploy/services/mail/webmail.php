<?php
// CMX One: Roundcube-Webmail unter webmail.<Domain> (eingebunden von services/mail/compose.yaml)
$config['product_name'] = 'CMX Webmail';
$config['language'] = 'de_CH';
$config['timezone'] = 'Europe/Zurich';
// Stalwart läuft im internen Docker-Netz; sein Zertifikat lautet auf mail.<Domain>, nicht auf „stalwart“
$ssl = ['ssl' => ['verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true]];
$config['imap_conn_options'] = $ssl;
$config['smtp_conn_options'] = $ssl;
$config['managesieve_host'] = 'tls://stalwart';
$config['managesieve_port'] = 4190;
$config['managesieve_conn_options'] = $ssl;
$config['smtp_user'] = '%u';
$config['smtp_pass'] = '%p';
$config['username_domain_forced'] = false;
$config['login_autocomplete'] = 2;
$config['use_https'] = true;
$config['proxy_whitelist'] = ['172.16.0.0/12', '10.0.0.0/8', '192.168.0.0/16'];
$config['support_url'] = '';
$config['enable_installer'] = false;
// Hell oder dunkel nach Systemeinstellung
$config['dark_mode'] = null;
