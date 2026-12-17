/**
 * Batch 1 Security & Authorization Automated Verification Test Suite
 */
const assert = require('assert');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test_jwt_secret_at_least_32_characters_for_unit_tests';
process.env.NODE_ENV = 'test';

let passed = 0;
let failed = 0;

function it(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    failed++;
  }
}

async function itAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    failed++;
  }
}

async function runTests() {
  console.log('\n--- 1. Testing Protect & RestrictTo Middleware ---');
  const { protect, restrictTo } = require('../middleware/protect');

  // Test 1: Anonymous request
  it('Anonymous user accessing protected route receives 401', async () => {
    let status = null;
    let jsonBody = null;
    const req = { cookies: {}, headers: {} };
    const res = {
      status: (s) => { status = s; return { json: (b) => { jsonBody = b; } }; }
    };
    await protect(req, res, () => {});
    assert.strictEqual(status, 401);
    assert.strictEqual(jsonBody.msg, 'Not logged in');
  });

  // Test 2: Student accessing admin-restricted middleware
  it('Student accessing admin-restricted route receives 403', () => {
    let status = null;
    let jsonBody = null;
    const req = { user: { role: 'student' } };
    const res = {
      status: (s) => { status = s; return { json: (b) => { jsonBody = b; } }; }
    };
    const adminCheck = restrictTo('admin');
    adminCheck(req, res, () => {});
    assert.strictEqual(status, 403);
    assert.strictEqual(jsonBody.msg, 'You do not have permission');
  });

  // Test 3: Instructor accessing admin-restricted middleware
  it('Instructor accessing admin-only route receives 403', () => {
    let status = null;
    let jsonBody = null;
    const req = { user: { role: 'instructor' } };
    const res = {
      status: (s) => { status = s; return { json: (b) => { jsonBody = b; } }; }
    };
    const adminCheck = restrictTo('admin');
    adminCheck(req, res, () => {});
    assert.strictEqual(status, 403);
  });

  // Test 4: Admin accessing admin-restricted middleware
  it('Admin accessing admin route succeeds to next()', () => {
    let nextCalled = false;
    const req = { user: { role: 'admin' } };
    const res = {};
    const adminCheck = restrictTo('admin');
    adminCheck(req, res, () => { nextCalled = true; });
    assert.strictEqual(nextCalled, true);
  });

  // Test 5: Rate Limiter enforcement
  console.log('\n--- 2. Testing Rate Limiter Middleware ---');
  const { createRateLimiter } = require('../middleware/rateLimiter');
  it('Rate limiter blocks requests exceeding threshold with HTTP 429', () => {
    const testLimiter = createRateLimiter({ windowMs: 1000, max: 3 });
    const req = { ip: '192.168.1.100', headers: {} };
    let status = null;
    let lastHeader = null;
    const res = {
      setHeader: (h, v) => { lastHeader = { [h]: v }; },
      status: (s) => { status = s; return { json: () => {} }; }
    };

    let nextCount = 0;
    const next = () => { nextCount++; };

    testLimiter(req, res, next); // 1
    testLimiter(req, res, next); // 2
    testLimiter(req, res, next); // 3
    testLimiter(req, res, next); // 4 (exceeded)

    assert.strictEqual(nextCount, 3);
    assert.strictEqual(status, 429);
  });

  // Test 6: User Controller IDOR & Role Escalation Prevention
  console.log('\n--- 3. Testing User Controller IDOR & Escalation Prevention ---');
  const UserController = require('../controllers/userController');

  await itAsync('Student cannot update another user profile (IDOR blocked with 403)', async () => {
    let status = null;
    let jsonBody = null;
    const req = {
      user: { _id: { toString: () => 'student_id_1' }, role: 'student' },
      params: { id: 'other_user_id_2' },
      body: { name: 'Hacked Name' }
    };
    const res = {
      status: (s) => { status = s; return { json: (b) => { jsonBody = b; } }; }
    };
    await UserController.updateUser(req, res);
    assert.strictEqual(status, 403);
    assert.strictEqual(jsonBody.msg, 'You do not have permission to update this user');
  });

  await itAsync('Anonymous user cannot update any user profile (returns 401)', async () => {
    let status = null;
    const req = { user: null, params: { id: 'any_id' }, body: {} };
    const res = {
      status: (s) => { status = s; return { json: () => {} }; }
    };
    await UserController.updateUser(req, res);
    assert.strictEqual(status, 401);
  });

  // Test 7: Verify Route Security and Removal of Backdoors
  console.log('\n--- 4. Testing Route Registrations & Backdoor Removals ---');
  const authRoutes = require('../routes/authRoutes');
  it('Verify /create-admin backdoor is deleted from authRoutes', () => {
    const hasCreateAdmin = authRoutes.stack.some(layer => layer.route && layer.route.path === '/create-admin');
    assert.strictEqual(hasCreateAdmin, false, 'Backdoor /create-admin MUST be deleted');
  });

  const missionRoutes = require('../routes/missionRoutes');
  it('Verify unauthenticated GET /seed route is deleted from missionRoutes', () => {
    const hasGetSeed = missionRoutes.stack.some(layer => layer.route && layer.route.path === '/seed' && layer.route.methods.get);
    assert.strictEqual(hasGetSeed, false, 'Unauthenticated GET /seed MUST be deleted');
  });

  // Test 8: Token Generation & Secure Cookie Options
  console.log('\n--- 5. Testing Token Generation & Cookie Security ---');
  const sendToken = require('../utils/sendToken');
  it('sendToken sets httpOnly, excludes password, and returns token', () => {
    let cookieName = null;
    let cookieVal = null;
    let cookieOpts = null;
    let resStatus = null;
    let resBody = null;

    const mockRes = {
      cookie: (name, val, opts) => {
        cookieName = name;
        cookieVal = val;
        cookieOpts = opts;
      },
      status: (s) => {
        resStatus = s;
        return { json: (b) => { resBody = b; } };
      }
    };

    const mockUser = {
      _id: '507f1f77bcf86cd799439011',
      name: 'Alice',
      email: 'alice@example.com',
      role: 'student',
      strike: 0
    };

    sendToken(mockUser, mockRes);

    assert.strictEqual(resStatus, 200);
    assert.strictEqual(cookieName, 'token');
    assert.strictEqual(cookieOpts.httpOnly, true);
    assert.strictEqual(resBody.success, true);
    assert.strictEqual(resBody.user.email, 'alice@example.com');
    assert.strictEqual(resBody.user.password, undefined, 'Password must NOT be in sendToken user response');
    assert.strictEqual(resBody.user.resetPasswordOtp, undefined, 'OTP must NOT be in sendToken user response');
  });

  // Test 9: Input Validation on Auth Controller
  console.log('\n--- 6. Testing Auth Controller Input Validation & Lowercase Normalization ---');
  const authController = require('../controllers/authController');
  await itAsync('Registration rejects passwords shorter than 6 characters', async () => {
    let status = null;
    let jsonBody = null;
    const req = { body: { name: 'Bob', email: 'bob@example.com', password: '123' } };
    const res = {
      status: (s) => { status = s; return { json: (b) => { jsonBody = b; } }; }
    };
    await authController.register(req, res);
    assert.strictEqual(status, 400);
    assert.strictEqual(jsonBody.msg, 'Password must be at least 6 characters long.');
  });

  await itAsync('Login rejects missing email or password', async () => {
    let status = null;
    const req = { body: { email: '' } };
    const res = {
      status: (s) => { status = s; return { json: () => {} }; }
    };
    await authController.login(req, res);
    assert.strictEqual(status, 400);
  });

  console.log(`\n========================================`);
  console.log(`Batch 1 Verification Results: ${passed} Passed, ${failed} Failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
