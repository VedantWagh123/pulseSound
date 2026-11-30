import express from 'express';
import { resolveYouTube, proxyStream, downloadYouTube, importYouTubeAdmin, debugYtdl, testInnerTubeOnRender } from '../controllers/youtubeController.js';
import upload from '../middleware/multer.js';

const youtubeRouter = express.Router();

youtubeRouter.post('/resolve', resolveYouTube);
youtubeRouter.get('/stream/:videoId', proxyStream);
youtubeRouter.get('/download/:videoId', downloadYouTube);
youtubeRouter.post('/import-admin', upload.any(), importYouTubeAdmin);
youtubeRouter.get('/debug', debugYtdl);
youtubeRouter.get('/test-innertube', testInnerTubeOnRender);

export default youtubeRouter;

