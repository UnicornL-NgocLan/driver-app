/**
 * Nén và thu nhỏ kích thước ảnh từ File bằng Canvas trước khi lưu vào state hoặc upload.
 * Giúp giảm mạnh dung lượng bộ nhớ (RAM), CPU và lưu lượng mạng di động.
 */
export const compressImageFile = (
    file: File,
    maxDimension: number = 1440,
    quality: number = 0.75
): Promise<string> => {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();

        img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            try {
                let { width, height } = img;
                if (width > maxDimension || height > maxDimension) {
                    if (width >= height) {
                        height = Math.round((height * maxDimension) / width);
                        width = maxDimension;
                    } else {
                        width = Math.round((width * maxDimension) / height);
                        height = maxDimension;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    throw new Error('Canvas 2D context unavailable');
                }

                ctx.drawImage(img, 0, 0, width, height);
                const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
                resolve(compressedDataUrl);
            } catch (err) {
                // Fallback sang đọc file gốc nếu canvas lỗi
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result as string);
                reader.onerror = () => reject(err);
                reader.readAsDataURL(file);
            }
        };

        img.onerror = (err) => {
            URL.revokeObjectURL(objectUrl);
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = () => reject(err);
            reader.readAsDataURL(file);
        };

        img.src = objectUrl;
    });
};

const generateFileName = (dataUrl: string) => {
    const mime = dataUrl.match(/^data:(.*?);base64,/);
    const ext = mime?.[1]?.split('/')[1] || 'jpg';
    return `${Date.now()}-${Math.random().toString(36).substring(2, 10)}.${ext}`;
};

/**
 * Chuyển DataURL sang Blob bằng fetch native (tránh vòng lặp atob từng byte trên main thread)
 * và upload lên Dropbox.
 */
export const uploadDataUrlToDropBox = async (dataUrl: string, accessToken: string) => {
    const fileName = generateFileName(dataUrl);
    const blob = await (await fetch(dataUrl)).blob();

    const response = await fetch('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/octet-stream',
            'Dropbox-API-Arg': JSON.stringify({
                path: `/images/${fileName}`,
                mode: 'add',
                autorename: true,
            }),
        },
        body: blob,
    });

    const data = await response.json();
    if (!response.ok || data.error_summary) {
        throw new Error(data.error_summary || 'Lỗi tải ảnh lên Dropbox');
    }
    return data;
};

/**
 * Tạo shared link Dropbox, có fallback lấy link có sẵn nếu bị lỗi shared_link_already_exists.
 */
export const createDropboxSharedLink = async (filePath: string, accessToken: string) => {
    const response = await fetch('https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            path: filePath,
            settings: {
                requested_visibility: 'public',
            },
        }),
    });

    const data = await response.json();
    if (!response.ok || !data?.url) {
        if (data?.error?.['.tag'] === 'shared_link_already_exists') {
            const listResponse = await fetch('https://api.dropboxapi.com/2/sharing/list_shared_links', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ path: filePath, direct_only: true }),
            });
            const listData = await listResponse.json();
            if (listData?.links && listData.links.length > 0) {
                return listData.links[0];
            }
        }
        throw new Error(data?.error_summary || 'Lỗi tạo đường dẫn ảnh Dropbox');
    }
    return data;
};
