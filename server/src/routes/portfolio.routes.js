const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { portfolioController } = require('../controllers/portfolio.controller');
const { authenticate } = require('../middleware/auth');

const router = Router();
const explanationLimit = rateLimit({
  windowMs: 60000,
  limit: 6,
  keyGenerator: (req) => req.user.userId,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: 'You can request another explanation in a minute.' },
});

router.get('/', authenticate, (req, res) => portfolioController.getPortfolio(req, res));
router.post('/explain', authenticate, explanationLimit, (req, res) => portfolioController.explain(req, res));
router.get('/leaderboard', (req, res) => portfolioController.getLeaderboard(req, res));

module.exports = router;
