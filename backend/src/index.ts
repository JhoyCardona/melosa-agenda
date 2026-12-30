import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import { UploadFileTypeError } from './config/multer';
import { invalidateOnWrite } from './services/publicCache';
import authRoutes from './routes/authRoutes';
import orderRoutes from './routes/orderRoutes';
import uploadRoutes from './routes/uploadRoutes';
import publicOrderRoutes from './routes/publicOrderRoutes';
import productDesignRoutes from './routes/productDesignRoutes';
import productVariantRoutes from './routes/productVariantRoutes';
import blockedDayRoutes from './routes/blockedDayRoutes';
import cakeSettingsRoutes from './routes/cakeSettingsRoutes';
import cakeDesignRoutes from './routes/cakeDesignRoutes';
import alfajorBoxRoutes from './routes/alfajorBoxRoutes';
import featuredDesignRoutes from './routes/featuredDesignRoutes';

dotenv.config();

const app = express();

// Render puts a proxy in front of the app. Without this, req.ip is the proxy's
// address, so the public rate limiters (5 orders / 15 min) count every client
// in one shared bucket — a few bookings or retries anywhere lock everyone out.
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());
app.use(invalidateOnWrite);
app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/public-orders', publicOrderRoutes);
app.use('/api/product-designs', productDesignRoutes);
app.use('/api/product-variants', productVariantRoutes);
app.use('/api/blocked-days', blockedDayRoutes);
app.use('/api/cake-settings', cakeSettingsRoutes);
app.use('/api/cake-designs', cakeDesignRoutes);
app.use('/api/alfajor-boxes', alfajorBoxRoutes);
app.use('/api/featured-designs', featuredDesignRoutes);

app.get('/', (req, res) => {
  res.json({ message: 'Melosa Agenda API running' });
});

// Without this, a rejected upload (multer's file-size limit or the image-only
// fileFilter in config/multer.ts) falls through to Express's default error
// handler, which returns an HTML page with the server's stack trace instead of
// a clean JSON 4xx — reachable from the public, unauthenticated upload route too.
app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  console.error('Unhandled error reaching the top-level handler:', error);

  if (error instanceof multer.MulterError) {
    const message =
      error.code === 'LIMIT_FILE_SIZE' ? 'La imagen no puede pesar más de 8 MB' : error.message;
    return res.status(400).json({ error: message });
  }

  // multer's fileFilter (config/multer.ts) rejects non-image uploads with its own
  // error class, whose message is safe and meant for the client.
  if (error instanceof UploadFileTypeError) {
    return res.status(400).json({ error: error.message });
  }

  // Anything else is unexpected (e.g. a controller without try/catch hitting a
  // database outage). Never echo its message: Prisma errors include the DB host
  // and query details. The full error is already in the server log above.
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'Ocurrió un error en el servidor. Intenta de nuevo.' });
});

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});