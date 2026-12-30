import { Router } from 'express';
import {
  createOrder,
  addOrderItem,
  getOrderById,
  getOrderByTicket,
  listOrders,
  getDaySummary,
  getDayGallery,
  downloadDayGalleryZip,
  getNotifications,
  updateOrder,
  updateOrderItem,
  deleteOrder,
  applyClientCredit,
  updatePickupTime,
} from '../controllers/orderController';
import { setCustomOrderPrice } from '../controllers/customOrderController';
import { getMonthSummary } from '../controllers/monthSummaryController';
import { authMiddleware } from '../middleware/authMiddleware';

const router = Router();

router.post('/', authMiddleware, createOrder);
router.post('/:orderId/items', authMiddleware, addOrderItem);
router.post('/:orderId/apply-credit', authMiddleware, applyClientCredit);
router.get('/day-summary', authMiddleware, getDaySummary);
router.get('/day-gallery', authMiddleware, getDayGallery);
router.get('/day-gallery/zip', authMiddleware, downloadDayGalleryZip);
router.get('/notifications', authMiddleware, getNotifications);
router.get('/month-summary', authMiddleware, getMonthSummary);
router.get('/ticket/:ticketNumber', authMiddleware, getOrderByTicket);
router.get('/:orderId', authMiddleware, getOrderById);
router.get('/', authMiddleware, listOrders);
router.patch('/:orderId', authMiddleware, updateOrder);
router.patch('/:orderId/pickup-time', authMiddleware, updatePickupTime);
router.patch('/:orderId/custom-price', authMiddleware, setCustomOrderPrice);
router.patch('/items/:itemId', authMiddleware, updateOrderItem);
router.delete('/:orderId', authMiddleware, deleteOrder);

export default router;