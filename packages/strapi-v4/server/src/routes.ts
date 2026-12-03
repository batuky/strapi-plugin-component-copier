const routes = {
  admin: {
    type: 'admin',
    routes: [
      {
        method: 'POST',
        path: '/copy',
        handler: 'copier.copy',
        config: {
          policies: ['admin::isAuthenticatedAdmin'],
        },
      },
    ],
  },
};

export default routes;
