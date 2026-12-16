const request = require('supertest');
const { getTestDb, closeTestDb, clearTestDb } = require('../testSetup');

jest.mock('../../scrapers', () => ({}));
jest.mock('../../scrapers/yahoo', () => ({ hasValidCookies: () => false }));
jest.mock('../../scheduler', () => ({ start: jest.fn(), isRunning: false }));
jest.mock('../../emailService', () => ({ sendTestEmail: jest.fn() }));

let app;
let db;
let Settings;
let EmailService;

beforeAll(() => {
    db = getTestDb();
    app = require('../../server');
    Settings = require('../../models/settings');
    EmailService = require('../../emailService');
});

beforeEach(() => {
    clearTestDb();
    Settings._resetCache();
    jest.clearAllMocks();
});

afterAll(() => closeTestDb());

test('round-trips legacy settings, replaces email and SMTP server, and tests the persisted replacement', async () => {
    await Settings.update({ email: 'old@example.com', smtpHost: 'old.example.com', smtpPass: 'existing-secret' });
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('smtpPort', JSON.stringify('465'));
    Settings._resetCache();

    const loaded = await request(app).get('/api/settings');
    expect(loaded.status).toBe(200);
    expect(loaded.body.smtpPort).toBe(465);
    const saved = await request(app).post('/api/settings').send({
        ...loaded.body, email: 'new@example.com', smtpHost: 'new.example.com'
    });
    expect(saved.status).toBe(200);
    Settings._resetCache();
    const reloaded = await request(app).get('/api/settings');
    expect(reloaded.body).toMatchObject({ email: 'new@example.com', smtpHost: 'new.example.com', smtpPort: 465, hasSmtpPass: true, smtpPass: null });
    expect(Settings.get().smtpPass).toBe('existing-secret');

    EmailService.sendTestEmail.mockImplementation(async () => {
        expect(Settings.get()).toMatchObject({ email: 'new@example.com', smtpHost: 'new.example.com', smtpPort: 465 });
        return { success: true };
    });
    const tested = await request(app).post('/api/settings/test-email');
    expect(tested.status).toBe(200);
    expect(tested.body.success).toBe(true);
    expect(EmailService.sendTestEmail).toHaveBeenCalledTimes(1);
});

test('stores Apify key encrypted, redacts reads and writes, and supports removal', async () => {
    const token = 'apify_api_mock_token_for_test';
    const saved = await request(app).post('/api/settings').send({ apifyKey: token });
    expect(saved.body.hasApifyKey).toBe(true);
    expect(saved.text).not.toContain(token);
    expect(db.prepare("SELECT value FROM settings WHERE key='apifyKey'").get().value).not.toContain(token);
    Settings._resetCache();
    expect(Settings.get().apifyKey).toBe(token);
    const loaded = await request(app).get('/api/settings');
    expect(loaded.body.hasApifyKey).toBe(true);
    expect(loaded.text).not.toContain(token);
    const removed = await request(app).post('/api/settings').send({ apifyKey: '' });
    expect(removed.body.hasApifyKey).toBe(false);
});
