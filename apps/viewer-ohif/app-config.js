/* Static official OHIF receives only a case-scoped application path. */
(() => {
  if (window.parent === window || window.parent.location.origin !== location.origin || !window.parent.alissViewer) {
    location.replace('/assigned');
    throw new Error('viewer-entry-rejected');
  }
  const boundary = window.parent.alissViewer;
  window.config = {
    routerBasename: '/ohif', showStudyList: false, extensions: [], modes: [],
    maxNumberOfWebWorkers: 2, showWarningMessageForCrossOrigin: false,
    showCPUFallbackMessage: false, showLoadingIndicator: true, showErrorDetails: 'never',
    defaultDataSourceName: 'aliss',
    dataSources: [{ namespace: '@ohif/extension-default.dataSourcesModule.dicomweb', sourceName: 'aliss', configuration: {
      friendlyName: 'Assigned synthetic study', name: 'aliss',
      qidoRoot: boundary.root, wadoRoot: boundary.root, wadoUriRoot: boundary.root,
      qidoSupportsIncludeField: false, imageRendering: 'wadors', thumbnailRendering: 'wadors',
      enableStudyLazyLoad: false, supportsFuzzyMatching: false, supportsWildcard: false,
      supportsReject: false, dicomUploadEnabled: false, bulkDataURI: { enabled: false },
      requestTransferSyntaxUID: '1.2.840.10008.1.2.1', omitQuotationForMultipartRequest: false,
    }}],
    httpErrorHandler: () => window.parent.dispatchEvent(new Event('aliss-viewer-invalidated')),
  };
  window.PUBLIC_URL = '/';
  window.browserImportFunction = moduleId => import(moduleId);
})();
