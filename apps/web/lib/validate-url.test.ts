import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAllowedChatHost,
  parseAndValidateChatUrl
} from './validate-url';
import { isPrivateOrReservedAddress } from './fetch-chat';

test('accepts only exact HTTPS ChatGPT share hosts and share paths', () => {
  assert.equal(isAllowedChatHost('chatgpt.com'), true);
  assert.equal(isAllowedChatHost('chat.openai.com'), true);
  assert.equal(isAllowedChatHost('evilchatgpt.com'), false);
  assert.equal(isAllowedChatHost('chatgpt.com.evil.example'), false);

  assert.equal(parseAndValidateChatUrl('https://chatgpt.com/share/valid_share-123').ok, true);
  assert.equal(parseAndValidateChatUrl('http://chatgpt.com/share/valid_share-123').ok, false);
  assert.equal(parseAndValidateChatUrl('https://user@chatgpt.com/share/valid_share-123').ok, false);
  assert.equal(parseAndValidateChatUrl('https://chatgpt.com:8443/share/valid_share-123').ok, false);
  assert.equal(parseAndValidateChatUrl('https://chatgpt.com/share/?path=invalid').ok, false);
  assert.equal(parseAndValidateChatUrl('https://chatgpt.com.evil.example/share/valid_share-123').ok, false);
});

test('recognizes private, loopback and reserved IP destinations', () => {
  for (const address of [
    '127.0.0.1',
    '10.0.0.8',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::1',
    'fc00::1',
    'fe80::1'
  ]) {
    assert.equal(isPrivateOrReservedAddress(address), true);
  }
  assert.equal(isPrivateOrReservedAddress('1.1.1.1'), false);
  assert.equal(isPrivateOrReservedAddress('2606:4700:4700::1111'), false);
});
