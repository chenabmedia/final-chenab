import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  calculateMobileMenuTop,
  DEFAULT_MOBILE_HEADER_HEIGHT,
} from '../src/lib/mobileMenu';

const ROOT = process.cwd();

test('calculateMobileMenuTop computes viewport offset directly below fixed header and handles invalid inputs', () => {
  assert.equal(calculateMobileMenuTop(65), 65);
  assert.equal(calculateMobileMenuTop(64.6), 65);
  assert.equal(calculateMobileMenuTop(64.2), 64);
  assert.equal(calculateMobileMenuTop(0), 0);
  assert.equal(calculateMobileMenuTop(-12), 0);
  assert.equal(calculateMobileMenuTop(undefined), DEFAULT_MOBILE_HEADER_HEIGHT);
  assert.equal(calculateMobileMenuTop(null), DEFAULT_MOBILE_HEADER_HEIGHT);
  assert.equal(calculateMobileMenuTop(Number.NaN), DEFAULT_MOBILE_HEADER_HEIGHT);
});

test('Navbar uses fixed viewport positioning, backdrop outside-tap closing, scroll lock, and closes on link clicks', () => {
  const navbarSrc = fs.readFileSync(path.join(ROOT, 'src/components/Navbar.tsx'), 'utf8');
  const indexCssSrc = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');

  assert.match(navbarSrc, /<header[\s\S]*fixed inset-x-0 top-0 z-50/);
  assert.match(navbarSrc, /id="mobile-navigation-backdrop"[\s\S]*fixed inset-x-0 bottom-0 z-40/);
  assert.match(navbarSrc, /id="mobile-navigation-drawer"[\s\S]*fixed inset-x-0 z-50/);
  assert.match(navbarSrc, /useBodyScrollLock\(mobileOpen\)/);
  assert.match(navbarSrc, /document\.addEventListener\('pointerdown'/);
  assert.match(navbarSrc, /onClick=\{closeMenu\}/);
  assert.match(indexCssSrc, /overflow-x:\s*clip/);
  assert.doesNotMatch(indexCssSrc, /overflow-x:\s*hidden/);
});

test('AdminPortalPage mobile navigation bar and sidebar use fixed viewport positioning and scroll lock', () => {
  const adminSrc = fs.readFileSync(path.join(ROOT, 'src/pages/AdminPortalPage.tsx'), 'utf8');

  assert.match(adminSrc, /fixed inset-x-0 top-0 z-50 flex h-16/);
  assert.match(adminSrc, /id="admin-mobile-sidebar"/);
  assert.match(adminSrc, /fixed inset-x-0 z-50 block overflow-y-auto overscroll-contain/);
  assert.match(adminSrc, /useBodyScrollLock\(mobileNavOpen\)/);
  assert.match(adminSrc, /document\.addEventListener\('pointerdown'/);
});
