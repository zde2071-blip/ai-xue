import io
import os
import socket
import ssl
import unittest
from unittest.mock import Mock, call, patch
from urllib.error import HTTPError

import calendar_subscription as calendar


def address(ip, port):
    ipv6 = ':' in ip
    return (socket.AF_INET6 if ipv6 else socket.AF_INET, socket.SOCK_STREAM,
            socket.IPPROTO_TCP, '', (ip, port, 0, 0) if ipv6 else (ip, port))


def redirect(location):
    return f'HTTP/1.1 302 Found\r\nLocation: {location}\r\n\r\n'.encode()


OK = b'HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nics'


class CalendarConnectionTests(unittest.TestCase):
    def setUp(self):
        self.dns = self.start_patch(patch('socket.getaddrinfo'))
        self.socket = self.start_patch(patch('socket.socket'))
        proxy = 'http://proxy.invalid:3210'
        self.start_patch(patch.dict(os.environ, {'http_proxy': proxy, 'https_proxy': proxy}, clear=True))

    def start_patch(self, patcher):
        self.addCleanup(patcher.stop)
        return patcher.start()

    def transport(self, *responses):
        self.sockets = [Mock() for _ in responses]
        for sock, response in zip(self.sockets, responses):
            if isinstance(response, Exception):
                sock.connect.side_effect = response
            else:
                sock.makefile.return_value = io.BytesIO(response)
        self.socket.side_effect = self.sockets

    def test_only_dials_verified_addresses_including_on_retry(self):
        first = address('2606:4700:4700::1111', 80)
        second = address('1.1.1.1', 80)
        self.dns.side_effect = [[first, second], [address('127.0.0.1', 80)]]
        self.transport(OSError('unreachable'), OK)
        self.assertEqual(calendar.fetch_calendar('http://calendar.example/feed'), b'ics')
        self.dns.assert_called_once_with('calendar.example', 80, type=socket.SOCK_STREAM)
        for sock, addr in zip(self.sockets, (first, second)):
            sock.connect.assert_called_once_with(addr[4])
            sock.settimeout.assert_called_once_with(20)
        self.sockets[0].close.assert_called_once()

    def test_https_uses_original_hostname_and_verifies_certificates(self):
        addr = address('8.8.8.8', 8443)
        self.dns.return_value = [addr]
        self.transport(OK)
        sock = self.sockets[0]
        with patch.object(ssl.SSLContext, 'wrap_socket', autospec=True, return_value=sock) as wrap:
            self.assertEqual(calendar.fetch_calendar('https://school.example:8443/feed'), b'ics')
        sock.connect.assert_called_once_with(addr[4])
        context, wrapped_socket = wrap.call_args.args
        self.assertIs(wrapped_socket, sock)
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertEqual(wrap.call_args.kwargs['server_hostname'], 'school.example')
        self.assertIn(b'\r\nHost: school.example:8443\r\n', sock.sendall.call_args.args[0])

    def test_redirect_rejects_mixed_public_and_nonpublic_answers_before_dial(self):
        for ip in ('10.0.0.1', '127.0.0.1', '169.254.1.2', '::1', 'fe80::1'):
            with self.subTest(ip=ip):
                self.socket.reset_mock()
                self.dns.side_effect = [[address('8.8.8.8', 80)],
                                        [address('1.1.1.1', 80), address(ip, 80)]]
                self.transport(redirect('http://next.example/feed'))
                with self.assertRaisesRegex(ValueError, '订阅地址需要是公开的日历链接。'):
                    calendar.fetch_calendar('http://first.example/feed')
                self.socket.assert_called_once()
                self.sockets[0].connect.assert_called_once_with(('8.8.8.8', 80))

    def test_public_redirect_pins_new_host_and_port(self):
        self.dns.side_effect = [[address('8.8.8.8', 80)], [address('1.1.1.1', 8080)]]
        self.transport(redirect('http://second.example:8080/feed'), OK)
        self.assertEqual(calendar.fetch_calendar('http://first.example/feed'), b'ics')
        self.assertEqual(self.dns.call_args_list, [
            call('first.example', 80, type=socket.SOCK_STREAM),
            call('second.example', 8080, type=socket.SOCK_STREAM)])
        self.sockets[0].connect.assert_called_once_with(('8.8.8.8', 80))
        self.sockets[1].connect.assert_called_once_with(('1.1.1.1', 8080))
        self.assertIn(b'\r\nHost: second.example:8080\r\n', self.sockets[1].sendall.call_args.args[0])

    def test_redirect_loop_remains_capped(self):
        self.dns.return_value = [address('8.8.8.8', 80)]
        limit = calendar.PublicRedirect.max_repeats + 1
        self.transport(*[redirect('/feed')] * limit)
        with self.assertRaises(HTTPError) as caught:
            calendar.fetch_calendar('http://first.example/feed')
        caught.exception.close()
        self.assertEqual(self.socket.call_count, limit)

    def test_oversized_response_read_is_bounded(self):
        self.dns.return_value = [address('8.8.8.8', 80)]
        self.transport(OK)
        body = b'x' * (calendar.MAX_BYTES + 32)
        stream = Mock(wraps=io.BytesIO(b'HTTP/1.1 200 OK\r\n\r\n' + body))
        self.sockets[0].makefile.return_value = stream
        with self.assertRaisesRegex(ValueError, '订阅内容超过 5 MB'):
            calendar.fetch_calendar('http://school.example/feed')
        stream.read.assert_called_once_with(calendar.MAX_BYTES + 1)


if __name__ == '__main__':
    unittest.main()
