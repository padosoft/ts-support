<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated;

use Padosoft\OpenApi\Definition\Api;
use Padosoft\OpenApi\Definition\ApiDefinition;

final class LibraryApi implements ApiDefinition
{
    public static function define(): Api
    {
        return new Api(
            title: 'Library',
            version: '1.0.0',
            modelVersion: 1,
            errorTypeBase: 'https://library.example/errors/',
            schemaBase: 'https://openapi.invalid/library/',
            schemaDirectory: __DIR__.'/json-schemas',
            endpoints: [
                Books\ListBooks\ListBooksEndpoint::class,
                Books\CreateBook\CreateBookEndpoint::class,
                Books\ImportBooks\ImportBooksEndpoint::class,
                Books\GetStatus\GetStatusEndpoint::class,
                Books\GetBook\GetBookEndpoint::class,
                Books\EditBook\EditBookEndpoint::class,
                Books\DeleteBook\DeleteBookEndpoint::class,
                Books\LendBook\LendBookEndpoint::class,
            ],
        );
    }
}
