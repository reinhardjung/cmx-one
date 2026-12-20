import { describe, expect, it } from 'vitest';
import { hostKeyCheckCommands, SSH_USER_RE, snippetExecutable, sshAddress } from '@cmx/contracts';
// @ts-expect-error – Plugin-Modul ohne Typen (deploy/termix-plugin)
import { command } from '../../deploy/termix-plugin/backend.mjs';

describe('7.1 Terminal-Regeln', () => {
  it('Snippet ausführbar: nicht leer, höchstens 16 000 Zeichen, keine Steuerzeichen ausser Tab/Zeilenumbruch', () => {
    expect(snippetExecutable('df -h')).toBe(true);
    expect(snippetExecutable('a\tb\r\nc')).toBe(true);
    expect(snippetExecutable('   \n')).toBe(false);
    expect(snippetExecutable('x'.repeat(16001))).toBe(false);
    expect(snippetExecutable('echo \u001b[31m')).toBe(false);
    expect(snippetExecutable('echo \u0000')).toBe(false);
  });
  it('SSH-Benutzer und Adresse wie Altversion', () => {
    expect(SSH_USER_RE.test('deploy')).toBe(true);
    expect(SSH_USER_RE.test('user@domain')).toBe(true);
    expect(SSH_USER_RE.test('-oProxyCommand')).toBe(false);
    expect(SSH_USER_RE.test('a b')).toBe(false);
    expect(sshAddress({ hostname: ' web1.example.ch ', ipAddress: '10.0.0.1' })).toBe('web1.example.ch');
    expect(sshAddress({ hostname: '', ipAddress: '10.0.0.1' })).toBe('10.0.0.1');
    // NetBird-IP eines vorbereiteten Hosting-Servers geht vor (Regel 96)
    expect(sshAddress({ hostname: 'web1.example.ch', ipAddress: '10.0.0.1', vpnIp: '100.92.10.7' })).toBe('100.92.10.7');
    expect(sshAddress({ hostname: 'web1.example.ch', ipAddress: '10.0.0.1', vpnIp: null })).toBe('web1.example.ch');
  });
  it('Host-Schlüssel am eigenen Computer prüfen: ED25519, Port nur wenn nicht 22, nur saubere Adressen (Regel 94)', () => {
    expect(hostKeyCheckCommands({ hostname: '', ipAddress: '185.215.165.204', sshPort: 22 })).toEqual({
      unix: 'ssh-keyscan -t ed25519 185.215.165.204 2>/dev/null | ssh-keygen -lf -',
      windows: 'cmd /c "ssh-keyscan -t ed25519 185.215.165.204 2>nul | ssh-keygen -lf -"',
    });
    expect(hostKeyCheckCommands({ hostname: 'web1.example.ch', ipAddress: '10.0.0.1', sshPort: 2222 })?.unix).toBe('ssh-keyscan -t ed25519 -p 2222 web1.example.ch 2>/dev/null | ssh-keygen -lf -');
    expect(hostKeyCheckCommands({ hostname: 'a;rm -rf ~', ipAddress: '10.0.0.1' })).toBeNull();
    expect(hostKeyCheckCommands({ hostname: '', ipAddress: '' })).toBeNull();
  });
  it('Befehlszeile für das Terminal: nur Base64 in einfachen Anführungszeichen, lange Inhalte in Zeilen', () => {
    const line = command("rm -rf '$HOME'; echo `id` $(whoami)") as string;
    expect(line.startsWith('sh -c "$(printf %s ')).toBe(true);
    expect(line).not.toMatch(/rm -rf|whoami|`/);
    const long = command('x'.repeat(3000)) as string;
    expect(long.split('\\\n').length).toBeGreaterThan(5);
  });
});
