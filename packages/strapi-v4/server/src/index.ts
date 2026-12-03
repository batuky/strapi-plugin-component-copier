import config from './config';
import copierController from './controllers/copier';
import routes from './routes';
import copierService from './services/copier';

const serverPlugin = {
  config,
  routes,
  controllers: {
    copier: copierController,
  },
  services: {
    copier: copierService,
  },
};

export default serverPlugin;
export { config, routes };
export type { ComponentCopierPluginConfig } from './config';
export type { CopierService, CopyServiceParams, CopyServiceResult } from './services/copier';
export type { ResolveServiceParams, ResolveServiceResult } from './services/resolve';
export type {
  CopyComponentRequestBody,
  ResolveReferencesRequestBody,
  StrapiV4Instance,
  StrapiV4KoaContext,
} from './types';
