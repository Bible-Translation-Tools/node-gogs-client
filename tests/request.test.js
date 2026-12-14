'use strict';
/**
 * Unit tests for lib/request.js.
 * These run against a local http server, so they need no Gogs server or config.json.
 */
;(function () {
  var assert = require('assert'),
      http = require('http'),
      Requester = require('../lib/request');

  var tokenUser = {token: 'secret-token-123'};
  var basicUser = {username: 'admin', password: 'hunter2'};
  var basicAuth = 'Basic ' + Buffer.from('admin:hunter2').toString('base64');

  /**
   * Asserts that a rejection value does not carry the user's credentials anywhere.
   */
  function assertNoCredentials(rejection) {
    assert.strictEqual(rejection.config, undefined, 'rejection must not include the axios config');
    assert.strictEqual(rejection.request, undefined, 'rejection must not include the axios request');
    var serialized = JSON.stringify(rejection);
    assert(serialized.indexOf('secret-token-123') < 0, 'token leaked: ' + serialized);
    assert(serialized.indexOf(basicAuth) < 0, 'basic auth leaked: ' + serialized);
    assert(serialized.indexOf('hunter2') < 0, 'password leaked: ' + serialized);
  }

  /**
   * Starts a server on a random local port. handler(req, body, res) is called once the body is read.
   */
  function startServer(handler, done) {
    var server = http.createServer(function (req, res) {
      var body = '';
      req.on('data', function (chunk) { body += chunk; });
      req.on('end', function () { handler(req, body, res); });
    });
    server.listen(0, '127.0.0.1', function () {
      done(server, 'http://127.0.0.1:' + server.address().port + '/api/v1');
    });
  }

  describe('request', function () {
    this.timeout(5000);

    describe('when the server gives no response', function () {
      var deadUrl;

      before(function (done) {
        // Bind a port, then close it, so connecting to it is refused
        startServer(function () {}, function (server, url) {
          deadUrl = url;
          server.close(done);
        });
      });

      it('rejects with a defined {status: 0} value', function () {
        var request = Requester(deadUrl);
        return request('users/search', tokenUser).then(function () {
          assert.fail('request should have rejected');
        }, function (rejection) {
          assert(rejection, 'rejection must be defined');
          assert.strictEqual(rejection.status, 0);
          assert.strictEqual(rejection.data, null);
          assert.strictEqual(rejection.code, 'ECONNREFUSED');
          assert.strictEqual(typeof rejection.message, 'string');
        });
      });

      it('does not expose a token', function () {
        return Requester(deadUrl)('users/search', tokenUser).then(function () {
          assert.fail('request should have rejected');
        }, assertNoCredentials);
      });

      it('does not expose basic auth credentials', function () {
        return Requester(deadUrl)('admin/users', basicUser, {username: 'x'}).then(function () {
          assert.fail('request should have rejected');
        }, assertNoCredentials);
      });
    });

    describe('when the connection drops before a response', function () {
      var server, url;

      before(function (done) {
        startServer(function (req) {
          req.socket.destroy();
        }, function (s, u) {
          server = s;
          url = u;
          done();
        });
      });

      after(function (done) {
        server.close(done);
      });

      it('rejects with {status: 0} and no credentials', function () {
        return Requester(url)('user', basicUser).then(function () {
          assert.fail('request should have rejected');
        }, function (rejection) {
          assert.strictEqual(rejection.status, 0);
          assert.strictEqual(rejection.data, null);
          assertNoCredentials(rejection);
        });
      });
    });

    describe('when the server responds with an error status', function () {
      var server, url;

      before(function (done) {
        startServer(function (req, body, res) {
          res.writeHead(404, {'Content-Type': 'application/json'});
          res.end(JSON.stringify({message: 'not found'}));
        }, function (s, u) {
          server = s;
          url = u;
          done();
        });
      });

      after(function (done) {
        server.close(done);
      });

      it('rejects with the status and data', function () {
        return Requester(url)('repos/a/b', tokenUser).then(function () {
          assert.fail('request should have rejected');
        }, function (rejection) {
          assert.strictEqual(rejection.status, 404);
          assert.deepEqual(rejection.data, {message: 'not found'});
        });
      });

      it('does not expose credentials', function () {
        return Requester(url)('repos/a/b', basicUser).then(function () {
          assert.fail('request should have rejected');
        }, assertNoCredentials);
      });
    });

    describe('request bodies', function () {
      var server, url, received;

      before(function (done) {
        startServer(function (req, body, res) {
          received = {method: req.method, body: body};
          res.writeHead(200, {'Content-Type': 'application/json'});
          res.end('{}');
        }, function (s, u) {
          server = s;
          url = u;
          done();
        });
      });

      after(function (done) {
        server.close(done);
      });

      beforeEach(function () {
        received = null;
      });

      it('sends no body for a GET with null data', function () {
        return Requester(url)('user', tokenUser, null).then(function () {
          assert.strictEqual(received.method, 'GET');
          assert.strictEqual(received.body, '');
        });
      });

      it('sends a false body on an explicit PUT', function () {
        return Requester(url)('some/flag', tokenUser, false, 'put').then(function () {
          assert.strictEqual(received.method, 'PUT');
          assert.strictEqual(received.body, 'false');
        });
      });

      it('sends a 0 body on an explicit PATCH', function () {
        return Requester(url)('some/count', tokenUser, 0, 'patch').then(function () {
          assert.strictEqual(received.method, 'PATCH');
          assert.strictEqual(received.body, '0');
        });
      });
    });
  });
})();
