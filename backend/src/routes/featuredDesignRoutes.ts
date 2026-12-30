import { Router } from 'express';
import { listFeaturedDesigns, saveFeaturedDesigns } from '../controllers/featuredDesignController';
import { authMiddleware } from '../middleware/authMiddleware';

const router = Router();

router.get('/', authMiddleware, listFeaturedDesigns);
// A successful PUT also clears the public catalog cache (invalidateOnWrite),
// so the home page shows the new favorites right away.
router.put('/', authMiddleware, saveFeaturedDesigns);

export default router;
