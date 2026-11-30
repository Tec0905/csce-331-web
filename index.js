
const express = require('express');
const path = require('path');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const pool = require('./db');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3000;

const ALLOWED_EMAILS = [
    'reveille.bubbletea@gmail.com',
    'aidentamu95@tamu.edu',
    'bwhitfield817@tamu.edu',
    'elijahhoang3@tamu.edu',
    'nishyanth.g@tamu.edu',
    'plazmapug87@tamu.edu'
];

// Make Express aware that Render sits behind a reverse proxy.
app.set('trust proxy', 1);

app.use(express.json());

// Session configuration
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 1000 * 60 * 60 * 8
    }
}));

// Passport configuration
app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => {
    done(null, user);
});

passport.deserializeUser((user, done) => {
    done(null, user);
});

// Google OAuth strategy
passport.use(new GoogleStrategy(
    {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: process.env.GOOGLE_CALLBACK_URL
    },
    (accessToken, refreshToken, profile, done) => {
        const email = profile.emails?.[0]?.value?.toLowerCase();
        const emailVerified = profile._json.email_verified === true;

        // Only allow the approved, verified Google account.
        if (!email || !emailVerified || !ALLOWED_EMAILS.includes(email)) {
            return done(null, false);
        }

        const user = {
            id: profile.id,
            email: email,
            name: profile.displayName
        };

        return done(null, user);
    }
));

// Authentication middleware
function requireAuth(req, res, next) {
    if (req.isAuthenticated()) {
        return next();
    }

    res.redirect('/login.html');
}

// Google login
app.get('/auth/google',
    passport.authenticate('google', {
        scope: ['profile', 'email']
    })
);

// Google callback
app.get('/auth/google/callback',
    passport.authenticate('google', {
        failureRedirect: '/login.html?error=unauthorized'
    }),
    (req, res) => {
        res.redirect('/');
    }
);

// Logout
app.get('/auth/logout', (req, res, next) => {
    req.logout((err) => {
        if (err) return next(err);

        req.session.destroy((sessionError) => {
            if (sessionError) return next(sessionError);

            res.clearCookie('connect.sid');
            res.redirect('/login.html');
        });
    });
});

// Current user API
app.get('/api/me', requireAuth, (req, res) => {
    res.json({
        authenticated: true,
        user: req.user
    });
});

// Login page
app.get(['/login', '/login.html'], (req, res) => {
    if (req.isAuthenticated()) {
        return res.redirect('/');
    }

    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// Portal Hub
app.get(['/', '/index.html'], requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Protected internal pages
app.get(
    ['/manager.html', '/cashier.html', '/kitchen.html'],
    requireAuth,
    (req, res) => {
        res.sendFile(
            path.join(__dirname, 'public', req.path.substring(1))
        );
    }
);

// Public kiosk
app.get('/kiosk.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'kiosk.html'));
});

// Weather feature (P3SM-22/23/24): protected employee view plus public kiosk lookup.
// Public, read-only lookup for the Customer Kiosk (no staff login required).
app.use('/api/kiosk/weather', require('./routes/weather'));
// The existing internal weather API remains protected.
app.use('/api/weather', requireAuth, require('./routes/weather'));
app.get('/weather.html', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'weather.html'));
});
// Public ordering assistant for the Customer Kiosk
app.use('/api/kiosk/chat', require('./routes/chat'));
// Public kiosk and cashier ordering API
app.use('/api/kiosk', require('./routes/kiosk'));
app.use('/api/order-status', require('./routes/order-status'));

// Protected employee APIs
app.use('/api/manager', requireAuth, require('./routes/manager'));
app.use('/api/kitchen', requireAuth, require('./routes/kitchen'));

// Static files (CSS, JS, images, etc.)
// Keep this AFTER the protected page routes.
app.use(express.static(path.join(__dirname, 'public')));

// Database test
app.get('/api/db-test', async (req, res) => {
    try {
        const result = await pool.query('SELECT NOW()');

        res.json({
            status: 'connected',
            databaseTime: result.rows[0].now
        });
    } catch (error) {
        console.error('DATABASE ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: error.message,
            code: error.code
        });
    }
});

// Health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on port ${port}`);
});
