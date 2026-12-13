import 'package:file_selector/file_selector.dart' as picker;
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

/// Standalone, local viewer route for Android and iOS hospital apps.
class CbctJawStudioPage extends StatefulWidget {
  const CbctJawStudioPage({super.key});

  @override
  State<CbctJawStudioPage> createState() => _CbctJawStudioPageState();
}

class _CbctJawStudioPageState extends State<CbctJawStudioPage> {
  static const _entry = 'packages/cbct_jaw_studio/index.html';
  late final WebViewController _controller;
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController();
    _load();
  }

  Future<List<String>> _pickFiles(FileSelectorParams params) async {
    if (params.mode == FileSelectorMode.save || !mounted) return [];
    try {
      final files = <picker.XFile>[];
      if (params.mode == FileSelectorMode.openMultiple) {
        files.addAll(await picker.openFiles());
      } else {
        final file = await picker.openFile();
        if (file != null) files.add(file);
      }
      if (!mounted) return [];
      return files.map((file) {
        final uri = Uri.parse(file.path);
        return uri.hasScheme ? uri.toString() : Uri.file(file.path).toString();
      }).toList();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to open the selected files.')),
        );
      }
      return [];
    }
  }

  void _showError() {
    if (!mounted) return;
    setState(() {
      _loading = false;
      _failed = true;
    });
  }

  Future<void> _load() async {
    try {
      await _controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      final platform = _controller.platform;
      if (platform is AndroidWebViewController) {
        await platform.setOnShowFileSelector(_pickFiles);
      }
      await _controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) {
            final uri = Uri.tryParse(request.url);
            final localViewer = uri != null &&
                uri.scheme == 'file' &&
                uri.path.endsWith('/$_entry');
            return localViewer
                ? NavigationDecision.navigate
                : NavigationDecision.prevent;
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame == true) _showError();
          },
          onPageFinished: (_) async {
            if (!mounted || _failed) return;
            try {
              // The host supplies navigation. Mobile imports use files or ZIP.
              await _controller.runJavaScript("""
                document.getElementById('videoToggle').hidden = true;
                document.querySelector('.import.folder').hidden = true;
                document.getElementById('full').hidden = true;
                document.getElementById('patientFull').hidden = true;
                document.getElementById('exportShell').hidden = true;
                document.querySelector('#examples .actions').hidden = true;
                if (!document.getElementById('study').textContent) {
                  throw new Error('CBCT assets failed to initialize');
                }
              """);
              if (mounted) setState(() => _loading = false);
            } catch (_) {
              _showError();
            }
          },
        ),
      );
      if (mounted) await _controller.loadFlutterAsset(_entry);
    } catch (_) {
      _showError();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('CBCT viewer')),
      body: SafeArea(
        child: _failed
            ? const Center(child: Text('Unable to load the local CBCT viewer.'))
            : Stack(
                fit: StackFit.expand,
                children: [
                  WebViewWidget(controller: _controller),
                  if (_loading)
                    const ColoredBox(
                      color: Color(0xff0c1119),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                ],
              ),
      ),
    );
  }
}
