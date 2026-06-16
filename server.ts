import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { initializeApp, getApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc, updateDoc, collection, getDocs } from 'firebase/firestore';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));



// Isomorphic Firebase system-backend setup
const serverFirebaseConfig = {
  apiKey: "AIzaSyBhklYTayWjf_Q1OalNiBwHrWJ9SNFHM0U",
  authDomain: "spl-central-server-7f853.firebaseapp.com",
  projectId: "spl-central-server-7f853",
  storageBucket: "spl-central-server-7f853.firebasestorage.app",
  messagingSenderId: "814847315236",
  appId: "1:814847315236:web:1a1b35efc67e30a7e2f7b1",
  measurementId: "G-YMJV9MDXMR"
};

let serverFirebaseApp: any;
async function getBackendAuthorizedFirestore() {
  if (getApps().length === 0) {
    serverFirebaseApp = initializeApp(serverFirebaseConfig);
  } else {
    serverFirebaseApp = getApp();
  }
  const authInstance = getAuth(serverFirebaseApp);
  const dbInstance = getFirestore(serverFirebaseApp);

  const email = 'system-backend@sastapremierleague.com';
  const password = 'SPLSystemSecurePass2026!';

  try {
    await signInWithEmailAndPassword(authInstance, email, password);
  } catch (err: any) {
    if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential' || err.code === 'auth/invalid-email') {
      try {
        await createUserWithEmailAndPassword(authInstance, email, password);
      } catch (regErr: any) {
        console.warn("Retrying registry fallback - creation warning:", regErr.message);
      }
    } else {
      console.warn("Auth initialization fallback warning - will retry credentials on operation.");
    }
  }

  return dbInstance;
}

// -------------------------------------------------------------
// MANUAL PAYMENT GATEWAY ENDPOINTS
// -------------------------------------------------------------

// Active checking health
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'Sasta Premier League Manual Payment Gateway Node v5.0' });
});

// SUBMIT payment verification receipt
app.post('/api/submit-manual-payment', async (req, res) => {
  const {
    gameId,
    username,
    offerId,
    offerTitle,
    offerType,
    priceINR,
    coinAmount,
    bonusAmount,
    totalCoins,
    appliedCouponCode,
    transactionId,
    utrNumber,
    screenshotUrl
  } = req.body;

  if (!gameId || !transactionId || !utrNumber || !screenshotUrl) {
    return res.status(400).json({ success: false, error: 'Mandatory payment fields are missing (Game ID, Transaction ID, UTR Number, Screenshot).' });
  }

  try {
    const backendDb = await getBackendAuthorizedFirestore();

    const submissionId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const docRef = doc(backendDb, 'payment_submissions', submissionId);

    const submissionData = {
      id: submissionId,
      gameId: gameId.trim(),
      username: (username || gameId).trim(),
      offerId: offerId,
      offerTitle: offerTitle,
      offerType: offerType || 'COINS',
      priceINR: Number(priceINR),
      coinAmount: Number(coinAmount),
      bonusAmount: Number(bonusAmount),
      totalCoins: Number(totalCoins),
      appliedCouponCode: appliedCouponCode || null,
      transactionId: transactionId.trim(),
      utrNumber: utrNumber.trim(),
      screenshotUrl: screenshotUrl, // Base64
      status: 'PENDING',
      submittedAt: new Date().toISOString()
    };

    await setDoc(docRef, submissionData);

    return res.json({
      success: true,
      message: 'Payment verified manually successfully submitted.',
      submissionId
    });
  } catch (err: any) {
    console.error('Error submitting payment:', err);
    return res.status(500).json({ success: false, error: err.message || 'Server error submitting verification receipt.' });
  }
});

// -------------------------------------------------------------
// SECURE WORKSPACE OWNER VALIDATION ENDPOINT
// -------------------------------------------------------------
app.post('/api/admin/verify-owner', async (req, res) => {
  const { passcode } = req.body;
  if (passcode === 'spl-admin-2026' || passcode === 'SPL-SR-80219') {
    return res.json({ 
      success: true, 
      role: 'OWNER', 
      message: 'Owner credentials verified successfully on secure backend node.' 
    });
  } else {
    return res.status(403).json({ success: false, error: 'Access Denied: Invalid security credentials for Sasta Premier League Root Owner.' });
  }
});

// ADMIN: Get all submissions
app.post('/api/admin/get-submissions', async (req, res) => {
  const { passcode } = req.body;
  if (passcode !== 'spl-admin-2026' && passcode !== 'SPL-SR-80219') {
    return res.status(403).json({ success: false, error: 'Access Denied: Invalid security passcode.' });
  }

  try {
    const backendDb = await getBackendAuthorizedFirestore();
    const subCol = collection(backendDb, 'payment_submissions');
    const snapshot = await getDocs(subCol);
    const submissions: any[] = [];
    snapshot.forEach(d => {
      submissions.push(d.data());
    });

    // Sort descending by submittedAt
    submissions.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

    return res.json({ success: true, submissions });
  } catch (err: any) {
    console.error('Error retrieving submissions:', err);
    return res.status(500).json({ success: false, error: err.message || 'Server error listing submissions.' });
  }
});

// ADMIN: Approve a submission
app.post('/api/admin/approve-submission', async (req, res) => {
  const { submissionId, passcode } = req.body;
  if (passcode !== 'spl-admin-2026' && passcode !== 'SPL-SR-80219') {
    return res.status(403).json({ success: false, error: 'Access Denied: Invalid security passcode.' });
  }

  if (!submissionId) {
    return res.status(400).json({ success: false, error: 'Submission ID is required.' });
  }

  try {
    const backendDb = await getBackendAuthorizedFirestore();

    // 1. Read submission
    const subRef = doc(backendDb, 'payment_submissions', submissionId);
    const subSnap = await getDoc(subRef);
    if (!subSnap.exists()) {
      return res.status(404).json({ success: false, error: 'Submission receipt not found.' });
    }

    const subData = subSnap.data();
    if (subData.status !== 'PENDING') {
      return res.status(400).json({ success: false, error: `This receipt has already been processed: status is ${subData.status}` });
    }

    // Defensive properties fallback extraction
    const gameIdClean = (subData.gameId || '').trim();
    if (!gameIdClean) {
      return res.status(400).json({ success: false, error: 'Cannot approve: Submission does not contain a valid client game ID.' });
    }

    const offerTitleClean = subData.offerTitle || 'Coins Package';
    const totalCoinsNum = Number(subData.totalCoins) || Number(subData.coinAmount) || 0;
    const priceINRNum = Number(subData.priceINR) || 0;
    const appliedCouponCodeStr = subData.appliedCouponCode || null;
    const bonusAmountNum = Number(subData.bonusAmount) || 0;
    const offerTypeStr = subData.offerType || 'COINS';

    // 2. Fetch/update user document safe balance increment
    const userRef = doc(backendDb, 'users', gameIdClean);
    const userSnap = await getDoc(userRef);
    const userData = userSnap.exists() ? userSnap.data() : {};

    const rawCoins = userData.coins !== undefined ? userData.coins : (userData.coinsClaimed !== undefined ? userData.coinsClaimed : 3500);
    const curCoins = Number(rawCoins) || 0;
    const curPurchases = Number(userData.purchaseCount) || 0;
    const curHistory = Array.isArray(userData.purchaseHistory) ? userData.purchaseHistory : [];

    const isPass = offerTypeStr === 'PASS' || offerTitleClean.toLowerCase().includes('pass') || offerTitleClean.toLowerCase().includes('vip');

    const newHistoryItem = {
      transactionId: submissionId,
      offerTitle: offerTitleClean,
      coinAmount: totalCoinsNum,
      pricePaidInr: priceINRNum,
      couponApplied: appliedCouponCodeStr || 'NONE',
      timestamp: new Date().toISOString()
    };

    const userUpdateFields: any = {
      coins: curCoins + totalCoinsNum,
      coinsClaimed: curCoins + totalCoinsNum,
      purchaseCount: curPurchases + 1,
      purchaseHistory: [...curHistory, newHistoryItem],
      updatedAt: new Date().toISOString()
    };

    if (isPass) {
      userUpdateFields.isPremium = true;
      userUpdateFields.premiumExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }

    await setDoc(userRef, userUpdateFields, { merge: true });

    // 3. Increment Coupon Use
    if (appliedCouponCodeStr) {
      try {
        const couponRef = doc(backendDb, 'coupons', appliedCouponCodeStr.toUpperCase());
        const couponSnap = await getDoc(couponRef);
        if (couponSnap.exists()) {
          const coupData = couponSnap.data();
          await updateDoc(couponRef, {
            usedCount: (coupData.usedCount || 0) + 1
          });
        }
      } catch (couponErr) {
        console.warn('Coupon counter update fail (non-blocking):', couponErr);
      }
    }

    // 4. Create an official transaction ledger document
    const txRef = doc(backendDb, 'transactions', submissionId);
    await setDoc(txRef, {
      id: submissionId,
      offerTitle: offerTitleClean,
      coinAmount: totalCoinsNum,
      bonusAmount: bonusAmountNum,
      pricePaidInr: priceINRNum,
      status: 'SUCCESS',
      timestamp: new Date().toISOString(),
      gameId: gameIdClean,
      amount: priceINRNum,
      coinsAdded: totalCoinsNum,
      packageName: offerTitleClean,
      userId: gameIdClean
    });

    // 5. Update submission state to APPROVED
    await updateDoc(subRef, {
      status: 'APPROVED',
      reviewedAt: new Date().toISOString(),
      reviewNotes: 'Verified and approved by admin.'
    });

    return res.json({
      success: true,
      message: 'Submission approved successfully. Balance updated and transaction ledger written.',
      creditedCoins: totalCoinsNum
    });
  } catch (err: any) {
    console.error('Approval failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Server error approving submission.' });
  }
});

// ADMIN: Reject a submission
app.post('/api/admin/reject-submission', async (req, res) => {
  const { submissionId, passcode, reviewNotes } = req.body;
  if (passcode !== 'spl-admin-2026' && passcode !== 'SPL-SR-80219') {
    return res.status(403).json({ success: false, error: 'Access Denied: Invalid security passcode.' });
  }

  if (!submissionId) {
    return res.status(400).json({ success: false, error: 'Submission ID is required.' });
  }

  try {
    const backendDb = await getBackendAuthorizedFirestore();

    const subRef = doc(backendDb, 'payment_submissions', submissionId);
    const subSnap = await getDoc(subRef);
    if (!subSnap.exists()) {
      return res.status(404).json({ success: false, error: 'Submission receipt not found.' });
    }

    const subData = subSnap.data();
    if (subData.status !== 'PENDING') {
      return res.status(400).json({ success: false, error: 'This receipt has already been processed.' });
    }

    await updateDoc(subRef, {
      status: 'REJECTED',
      reviewedAt: new Date().toISOString(),
      reviewNotes: reviewNotes || 'Rejected by Administrator.'
    });

    return res.json({
      success: true,
      message: 'Submission rejected successfully.'
    });
  } catch (err: any) {
    console.error('Rejection failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Server error rejecting submission.' });
  }
});

// -------------------------------------------------------------
// VITE MIDDLEWARE SETUP
// -------------------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running at http://localhost:${PORT}`);
  });
}

startServer();
