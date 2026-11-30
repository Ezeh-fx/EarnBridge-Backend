import { Router } from 'express';
import {
  ayetCallback,
  offerwallAdCallback,
} from '../controllers/callback.controller.js';

export const callbackRouter = Router();

callbackRouter.get('/ayet', ayetCallback);
callbackRouter.post('/offerwall-ad', offerwallAdCallback);
