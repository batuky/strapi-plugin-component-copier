import config from './config';
import copierController from './controllers/copier';
import routes from './routes';
import copierService from './services/copier';

const server = {
  config,
  routes,
  controllers: {
    copier: copierController,
  },
  services: {
    copier: copierService,
  },
};

export default server;
