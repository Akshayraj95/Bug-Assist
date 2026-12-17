import { describe, expect, it } from 'vitest';
import { clickTarget, describe as describeEl, hintOf } from '@/content/steps-capture';

describe('click targets and hints for unnamed controls', () => {
  it('an icon inside a named dropdown trigger becomes that trigger', () => {
    document.body.innerHTML = `
      <ul><li class="oxd-userdropdown">
        <span class="oxd-userdropdown-tab"><img alt=""><p class="oxd-userdropdown-name">Paul Collings</p>
          <i class="oxd-icon bi-caret-down-fill oxd-userdropdown-icon" id="icon"></i></span>
        <ul role="menu"><li><a role="menuitem" href="/logout">Logout</a></li></ul>
      </li></ul>`;
    const icon = document.getElementById('icon')!;
    const el = clickTarget(icon);
    expect(el.className).toBe('oxd-userdropdown-tab');
    const t = describeEl(el);
    expect(t.name).toContain('Paul Collings');
    expect(t.hint).toBe('user dropdown');
    const logout = describeEl(document.querySelector('[role=menuitem]')!);
    expect(logout).toMatchObject({ role: 'menuitem', name: 'Logout', context: 'a menu' });
  });
  it('hints come only from class names made of UI words', () => {
    document.body.innerHTML = `<div class="modal-header"><i class="bi-x close-icon" id="c"></i></div>
      <div class="address-line"><i id="a"></i></div><button class="btn-caret-down" id="d"></button>`;
    expect(hintOf(document.getElementById('c')!)).toBe('close');
    expect(hintOf(document.getElementById('a')!)).toBeUndefined();
    expect(hintOf(document.getElementById('d')!)).toBe('button');
  });
});
